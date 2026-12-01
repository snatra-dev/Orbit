import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { GmailMessage } from "@/lib/gmail/message";
import { localParts } from "@/lib/time";
import { schema } from "@/server/db";
import { GoogleApiError, type GmailClient } from "@/server/integrations/google";
import {
  approveCandidate,
  countPending,
  listCandidates,
  mergeCandidate,
  rejectCandidate,
  restoreCandidate,
} from "@/server/services/candidates";
import type { ServiceContext } from "@/server/services/context";
import {
  addGmailFilter,
  getCandidateEmail,
  MAX_MESSAGES_PER_SCAN,
  listGmailFilters,
  removeGmailFilter,
  scanGmail,
  scanGmailIfDue,
} from "@/server/services/gmail";
import { createItem, getItem } from "@/server/services/items";
import { updateSettings } from "@/server/services/settings";
import { createTestDb } from "../helpers/db";

Object.assign(process.env, {
  DATABASE_URL: "postgres://test:test@localhost:5432/test",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
  GOOGLE_CLIENT_ID: "id",
  GOOGLE_CLIENT_SECRET: "secret",
  ALLOWED_EMAILS: "me@example.com",
});

// Friday 20 Nov 2026, 10:00 IST.
const now = new Date("2026-11-20T04:30:00Z");
const ctx: ServiceContext = { now, source: "manual" };
const b64 = (s: string) => Buffer.from(s).toString("base64url");
const local = (d: Date | null) => (d ? `${localParts(d).date} ${localParts(d).time}` : null);

function message(id: string, subject: string, body: string, from = "Prof <prof@pilani.bits-pilani.ac.in>", labels = ["INBOX"]): GmailMessage {
  return {
    id,
    threadId: `t-${id}`,
    internalDate: String(now.getTime() - 3_600_000),
    labelIds: labels,
    payload: {
      mimeType: "text/plain",
      headers: [
        { name: "Subject", value: subject },
        { name: "From", value: from },
      ],
      body: { data: b64(body) },
    },
  };
}

/** In-memory Gmail: a mailbox plus a history log. */
class FakeGmail implements GmailClient {
  box = new Map<string, GmailMessage>();
  history: { id: string; historyId: number }[] = [];
  historyId = 100;
  expire = false;
  calls: string[] = [];
  deliver(m: GmailMessage) {
    this.box.set(m.id, m);
    this.history.push({ id: m.id, historyId: ++this.historyId });
  }
  async getProfile() {
    return { emailAddress: "me@gmail.com", historyId: String(this.historyId) };
  }
  async listHistory(start: string) {
    this.calls.push(`history:${start}`);
    if (this.expire) throw new GoogleApiError(404, "Requested entity was not found.");
    const added = this.history.filter((h) => h.historyId > Number(start)).map((h) => ({ id: h.id, threadId: `t-${h.id}` }));
    return { added, historyId: String(this.historyId) };
  }
  async listMessages(query: string) {
    this.calls.push(`search:${query}`);
    return [...this.box.values()].map((m) => ({ id: m.id, threadId: m.threadId }));
  }
  /** Simulates Google's per-minute limit: reads after this many fail with a quota error. */
  quotaAfter = Infinity;
  reads = 0;
  async getMessage(id: string) {
    if (++this.reads > this.quotaAfter) {
      throw new GoogleApiError(403, "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user'");
    }
    const m = this.box.get(id);
    if (!m) throw new GoogleApiError(404, "gone");
    return m;
  }
  async sendRaw() {
    return { id: "sent" };
  }
}

let testDb: Awaited<ReturnType<typeof createTestDb>>;
let gmail: FakeGmail;
const hooks = globalThis as { __orbitGmailClient?: GmailClient };

beforeAll(async () => {
  testDb = await createTestDb();
}, 60_000);
afterAll(async () => {
  hooks.__orbitGmailClient = undefined;
  await testDb.close();
});
beforeEach(async () => {
  await testDb.db.delete(schema.candidates);
  await testDb.db.delete(schema.items);
  await testDb.db.delete(schema.gmailFilters);
  await testDb.db.delete(schema.googleConnections);
  await testDb.db.insert(schema.googleConnections).values({ purpose: "gmail", googleEmail: "me@gmail.com", refreshTokenEnc: "v1.unused" });
  gmail = new FakeGmail();
  hooks.__orbitGmailClient = gmail;
});

const QUIZ = message("q1", "DBMS Quiz 2", "Dear students,\nQuiz 2 will be held on 27 Nov 2026 at 5:30 PM in F102.");
const HACK = message("h1", "HackBITS registrations open", "Register by 30th November, 11:59 PM on Devfolio.", "Coding Club <club@bits-pilani.ac.in>");
const PROMO = message("p1", "Sale ends 25 Nov", "Last date for the sale is 25 Nov!", "Shop <deals@shop.com>", ["INBOX", "CATEGORY_PROMOTIONS"]);

describe("Gmail scan", () => {
  it("first scan reads the past week into the Review inbox; later scans only read new mail", async () => {
    gmail.deliver(QUIZ);
    gmail.deliver(PROMO);
    const first = await scanGmail(ctx);
    expect(first).toMatchObject({ messages: 2, read: 1, found: 1 });
    expect(gmail.calls[0]).toMatch(/^search:.*newer_than:7d/);

    gmail.deliver(HACK);
    const second = await scanGmail(ctx);
    expect(second).toMatchObject({ messages: 1, found: 1 });
    expect(gmail.calls.at(-1)).toBe("history:102");

    // Nothing new: nothing happens, and re-reading the same mail never duplicates.
    expect(await scanGmail(ctx)).toMatchObject({ messages: 0, found: 0 });
    const inbox = await listCandidates();
    expect(inbox.map((c) => c.title).sort()).toEqual(["DBMS Quiz 2", "HackBITS registrations open"]);
    const quiz = inbox.find((c) => c.title === "DBMS Quiz 2")!;
    expect(quiz).toMatchObject({ type: "event", extractor: "heuristic", emailFrom: "Prof <prof@pilani.bits-pilani.ac.in>" });
    expect(quiz.suggestedArea?.slug).toBe("academics");
    expect(quiz.gmailUrl).toBe("https://mail.google.com/mail/?authuser=me%40gmail.com#all/t-q1");
    expect(local(quiz.startAt)).toBe("2026-11-27 17:30");
  });

  it("reads campus mail that Gmail filed under Forums, but still skips other senders' Forums mail", async () => {
    // Course announcements via Nalanda land in Gmail's Forums tab (seen on the real inbox).
    gmail.deliver(
      message("n1", "EEE U111: Revised Comprehensive exam", "The comprehensive exam will be held on 9 Dec 2026 at 9:30 AM.", "Prof via Nalanda <nalanda@pilani.bits-pilani.ac.in>", ["CATEGORY_FORUMS"]),
    );
    gmail.deliver(message("f1", "Group digest", "Quiz night on 25 Nov 2026 at 8 PM.", "Group <digest@groups.example.com>", ["CATEGORY_FORUMS"]));
    expect(await scanGmail(ctx)).toMatchObject({ messages: 2, read: 1, found: 1 });
    expect((await listCandidates()).map((c) => c.title)).toEqual(["EEE U111: Revised Comprehensive exam"]);
  });

  it("keeps what it read when Google asks it to slow down, and finishes on the next scan", async () => {
    await scanGmail(ctx); // sets the cursor
    gmail.deliver(QUIZ);
    gmail.deliver(HACK);
    gmail.quotaAfter = gmail.reads + 1; // the second read hits the limit
    expect(await scanGmail(ctx)).toMatchObject({ read: 1, found: 1, stoppedEarly: true });
    expect(await countPending()).toBe(1);

    gmail.quotaAfter = Infinity;
    expect(await scanGmail(ctx)).toMatchObject({ messages: 2, found: 1, stoppedEarly: false });
    expect(await countPending()).toBe(2); // the quiz isn't added twice
  });

  it("after a long gap, reads the newest mail and moves on instead of re-reading the oldest forever", async () => {
    await scanGmail(ctx);
    for (let i = 0; i < MAX_MESSAGES_PER_SCAN + 5; i++) gmail.deliver(message(`b${i}`, `Note ${i}`, "No dates here."));
    const first = await scanGmail(ctx);
    expect(first).toMatchObject({ messages: MAX_MESSAGES_PER_SCAN, truncated: true });
    // The cursor moved past the backlog: the next scan sees nothing new.
    expect(await scanGmail(ctx)).toMatchObject({ messages: 0 });
  });

  it("recovers when Gmail's history cursor has expired", async () => {
    await scanGmail(ctx);
    gmail.deliver(QUIZ);
    gmail.expire = true;
    expect(await scanGmail(ctx)).toMatchObject({ found: 1 });
    expect(gmail.calls.at(-1)).toMatch(/newer_than:3d/);
  });

  it("applies allow and block filters", async () => {
    await addGmailFilter({ kind: "allow", matchType: "domain", value: "@pilani.bits-pilani.ac.in" });
    gmail.deliver(QUIZ);
    gmail.deliver(HACK); // bits-pilani.ac.in but not the pilani subdomain → not allowed
    expect(await scanGmail(ctx)).toMatchObject({ read: 1, found: 1 });

    const filters = await listGmailFilters();
    expect(filters).toEqual([expect.objectContaining({ kind: "allow", matchType: "domain", value: "pilani.bits-pilani.ac.in" })]);
    await removeGmailFilter(filters[0]!.id);
    await expect(addGmailFilter({ kind: "block", matchType: "sender", value: "not-an-email" })).rejects.toThrow(/email address/);
  });

  it("flags a likely duplicate of an existing item, and skips one already waiting", async () => {
    const existing = await createItem({ type: "event", title: "Quiz 2 DBMS", startAt: new Date("2026-11-27T12:00:00Z") }, ctx);
    gmail.deliver(QUIZ);
    gmail.deliver(message("q2", "Reminder: DBMS Quiz 2", "Quiz 2 on 27 Nov 2026 at 5:30 PM, F102."));
    await scanGmail(ctx);
    const inbox = await listCandidates();
    expect(inbox).toHaveLength(1);
    expect(inbox[0]!.duplicateOf?.id).toBe(existing.id);
  });

  it("only scans from the tick when the interval has passed", async () => {
    await updateSettings({ gmailScanHours: 4 });
    expect(await scanGmailIfDue(ctx)).not.toBeNull();
    expect(await scanGmailIfDue({ now: new Date(now.getTime() + 3_600_000) })).toBeNull();
    expect(await scanGmailIfDue({ now: new Date(now.getTime() + 4 * 3_600_000) })).not.toBeNull();
  });

  it("does nothing without a Gmail connection", async () => {
    await testDb.db.delete(schema.googleConnections);
    expect(await scanGmail(ctx)).toBeNull();
  });
});

describe("Review inbox decisions", () => {
  async function inboxWith(m: GmailMessage) {
    gmail.deliver(m);
    await scanGmail(ctx);
    return (await listCandidates())[0]!;
  }

  it("approve creates a Gmail-sourced item with a link back to the email", async () => {
    const c = await inboxWith(QUIZ);
    const item = await approveCandidate({ id: c.id }, ctx);
    expect(item).toMatchObject({ title: "DBMS Quiz 2", type: "event", source: "gmail", sourceRef: "q1" });
    expect(item.area?.slug).toBe("academics");
    expect(item.links).toEqual([{ url: c.gmailUrl, label: "Email" }]);
    expect(item.notes).toContain("Quiz 2 will be held on 27 Nov 2026 at 5:30 PM");
    expect(await countPending()).toBe(0);
    await expect(approveCandidate({ id: c.id }, ctx)).rejects.toThrow(/already approved/);
  });

  it("edit then approve uses the corrections", async () => {
    const c = await inboxWith(HACK);
    const item = await approveCandidate(
      { id: c.id, edits: { title: "HackBITS registration", type: "task", date: "2026-11-29", time: "18:00", areaId: null, priority: 1 } },
      ctx,
    );
    expect(item).toMatchObject({ title: "HackBITS registration", priority: 1, area: null });
    expect(local(item.dueAt)).toBe("2026-11-29 18:00");
  });

  it("merge adds the email to an existing item, keeping its date", async () => {
    const existing = await createItem({ type: "event", title: "OS quiz", startAt: new Date("2026-11-26T08:00:00Z") }, ctx);
    const c = await inboxWith(QUIZ);
    const merged = await mergeCandidate({ id: c.id, itemId: existing.id }, ctx);
    expect(merged.startAt?.toISOString()).toBe("2026-11-26T08:00:00.000Z");
    expect(merged.links.map((l) => l.label)).toEqual(["Email"]);
    expect(merged.notes).toContain("From email “DBMS Quiz 2”");
    const [row] = await testDb.db.select().from(schema.candidates).where(eq(schema.candidates.id, c.id));
    expect(row).toMatchObject({ status: "merged", itemId: existing.id });

    // An undated item takes the email's date.
    const undated = await createItem({ type: "event", title: "Hackathon", startAt: new Date("2026-12-01T00:00:00Z") }, ctx);
    expect((await getItem(undated.id, ctx)).startAt).not.toBeNull();
  });

  it("reject hides it; restore brings it back", async () => {
    const c = await inboxWith(QUIZ);
    await rejectCandidate(c.id, ctx);
    expect(await listCandidates()).toEqual([]);
    expect((await listCandidates("rejected")).map((r) => r.id)).toEqual([c.id]);
    await restoreCandidate(c.id);
    expect(await countPending()).toBe(1);
  });
});

describe("Show full email", () => {
  const REPLY = message(
    "r1",
    "Re: Lab viva",
    "The viva is on 26 Nov 2026 at 2 PM.\nBring your record.\n\nOn Mon, 16 Nov 2026, TA wrote:\n> Old schedule: 18 Nov",
  );

  it("fetches the email the suggestion came from, quoted part included, without storing it", async () => {
    gmail.deliver(REPLY);
    await scanGmail(ctx);
    const [c] = await listCandidates();
    const email = await getCandidateEmail(c!.id);
    expect(email).toMatchObject({ subject: "Re: Lab viva", from: "Prof <prof@pilani.bits-pilani.ac.in>" });
    expect(email.text).toContain("Bring your record.");
    expect(email.text).toContain("> Old schedule: 18 Nov");
    expect(email.date).toBe(new Date(now.getTime() - 3_600_000).toISOString());
  });

  it("explains when the email is gone, Gmail is disconnected or the suggestion doesn't exist", async () => {
    gmail.deliver(REPLY);
    await scanGmail(ctx);
    const [c] = await listCandidates();
    gmail.box.delete("r1");
    await expect(getCandidateEmail(c!.id)).rejects.toThrow(/no longer in your Gmail/);
    await testDb.db.delete(schema.googleConnections);
    await expect(getCandidateEmail(c!.id)).rejects.toThrow(/isn't connected/);
    await expect(getCandidateEmail("00000000-0000-0000-0000-000000000000")).rejects.toThrow(/no longer exists/);
  });
});
