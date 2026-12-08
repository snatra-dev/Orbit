import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { GmailMessage } from "@/lib/gmail/message";
import { localParts } from "@/lib/time";
import { schema } from "@/server/db";
import { GoogleApiError, type GmailClient } from "@/server/integrations/google";
import {
  addFromEmail,
  approveCandidate,
  approveCandidates,
  countPending,
  emailDraft,
  listCandidates,
  mergeCandidate,
  rejectCandidate,
  restoreCandidate,
} from "@/server/services/candidates";
import type { ServiceContext } from "@/server/services/context";
import {
  addGmailFilter,
  backfillEmails,
  countUnreadEmails,
  EMAIL_KEEP_DAYS,
  getCandidateEmail,
  listEmails,
  openEmail,
  toMailRow,
  setEmailUnread,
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
    // The per-scan read/unread refresh: not part of the scan's call log.
    if (query.startsWith("is:unread")) {
      return [...this.box.values()].filter((m) => m.labelIds?.includes("UNREAD")).map((m) => ({ id: m.id, threadId: m.threadId }));
    }
    this.calls.push(`search:${query}`);
    // Honour Gmail's after:/before: (unix seconds), as the back-fill relies on them; newest first.
    const after = Number(/after:(\d+)/.exec(query)?.[1] ?? -Infinity);
    const before = Number(/before:(\d+)/.exec(query)?.[1] ?? Infinity);
    const subject = /subject:"([^"]*)"/.exec(query)?.[1]?.toLowerCase();
    const subjectOf = (m: GmailMessage) => m.payload?.headers?.find((h) => h.name === "Subject")?.value.toLowerCase() ?? "";
    return [...this.box.values()]
      .filter((m) => Number(m.internalDate) / 1000 > after && Number(m.internalDate) / 1000 < before)
      .filter((m) => !subject || subjectOf(m).includes(subject))
      .sort((a, b) => Number(b.internalDate) - Number(a.internalDate))
      .map((m) => ({ id: m.id, threadId: m.threadId }));
  }
  modified: string[] = [];
  async setUnread(id: string, unread: boolean) {
    const m = this.box.get(id);
    if (!m) throw new GoogleApiError(404, "gone");
    const labels = (m.labelIds ?? []).filter((l) => l !== "UNREAD");
    m.labelIds = unread ? [...labels, "UNREAD"] : labels;
    this.modified.push(`${id}:${unread ? "unread" : "read"}`);
  }
  /** Someone reads the email in Gmail itself. */
  readInGmail(id: string) {
    const m = this.box.get(id)!;
    m.labelIds = (m.labelIds ?? []).filter((l) => l !== "UNREAD");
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
  await testDb.db.delete(schema.emails);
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
const SPAM = message("s1", "You won", "Claim by 25 Nov 2026!", "Spammer <x@spam.example>", ["SPAM"]);

describe("Gmail scan", () => {
  it("first scan reads the past week into the Review inbox; later scans only read new mail", async () => {
    gmail.deliver(QUIZ);
    gmail.deliver(SPAM);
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

  it("reads Promotions/Social/Forums mail and keeps only what looks useful", async () => {
    // Course announcements via Nalanda land in Forums; MathWorks/Unstop mail in Promotions.
    gmail.deliver(
      message("n1", "EEE U111: Revised Comprehensive exam", "The comprehensive exam will be held on 9 Dec 2026 at 9:30 AM.", "Prof via Nalanda <nalanda@pilani.bits-pilani.ac.in>", ["CATEGORY_FORUMS"]),
    );
    gmail.deliver(
      message("f1", "Win INR 1 Million with SBI Life IdeationX 3.0", "Apply today. Register by 28 Nov 2026 to take part.", "Team Unstop <noreply@unstop.news>", ["INBOX", "CATEGORY_PROMOTIONS"]),
    );
    gmail.deliver(PROMO); // a sale: dropped
    // Both kept; only the campus one is searched for dates (Unstop is external).
    expect(await scanGmail(ctx)).toMatchObject({ messages: 3, read: 1, found: 1 });
    expect((await listEmails()).map((e) => e.gmailMessageId).sort()).toEqual(["f1", "n1"]);
  });

  it("lists mail from outside BITS as External, but never suggests dates from it", async () => {
    gmail.deliver(message("x1", "Hackathon registrations close soon", "Register by 28 Nov 2026 at 11:59 PM.", "Devfolio <team@devfolio.co>"));
    gmail.deliver(HACK); // campus sender
    expect(await scanGmail(ctx)).toMatchObject({ messages: 2, read: 1, found: 1 });
    expect((await listCandidates()).map((c) => c.gmailMessageId)).toEqual(["h1"]);
    const rows = (await listEmails()).map(toMailRow);
    expect(rows.find((r) => r.messageId === "x1")).toMatchObject({ external: true, hasSuggestion: false });
    expect(rows.find((r) => r.messageId === "h1")).toMatchObject({ external: false, hasSuggestion: true });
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

  it("a suggestion from a previously connected Gmail links to a search, and finds its email in this mailbox", async () => {
    // Found in the old (personal) mailbox: a forwarded copy with its own id, not in All mail.
    gmail.deliver({ ...REPLY, id: "old1", threadId: "t-old1" });
    await scanGmail(ctx);
    await testDb.db.delete(schema.emails);
    gmail.box.delete("old1");
    // The original, in the mailbox connected now.
    gmail.deliver({ ...REPLY, id: "bits1", threadId: "t-bits1" });
    const [c] = await listCandidates();
    expect(c!.gmailUrl).toBe(`https://mail.google.com/mail/?authuser=me%40gmail.com#search/${encodeURIComponent('subject:"Lab viva"')}`);

    const email = await getCandidateEmail(c!.id);
    expect(email.text).toContain("Bring your record.");
    const [after] = await listCandidates();
    expect(after).toMatchObject({ gmailMessageId: "bits1", gmailThreadId: "t-bits1" });
  });

  it("a suggestion from a previously connected Gmail gets the direct link of the same email in All mail", async () => {
    gmail.deliver({ ...REPLY, id: "old1", threadId: "t-old1" });
    await scanGmail(ctx);
    await testDb.db.delete(schema.emails);
    gmail.box.delete("old1");
    // The new mailbox's scan reads the original; it isn't suggested twice.
    gmail.deliver({ ...REPLY, id: "bits1", threadId: "t-bits1" });
    await scanGmail(ctx);
    const list = await listCandidates();
    expect(list).toHaveLength(1);
    expect(list[0]!.gmailUrl).toBe("https://mail.google.com/mail/?authuser=me%40gmail.com#all/t-bits1");
    const [after] = await listCandidates();
    expect(after).toMatchObject({ gmailMessageId: "bits1", gmailThreadId: "t-bits1" });
  });

  it("explains when the email is gone, Gmail is disconnected or the suggestion doesn't exist", async () => {
    gmail.deliver(REPLY);
    await scanGmail(ctx);
    const [c] = await listCandidates();
    gmail.box.delete("r1");
    await expect(getCandidateEmail(c!.id)).rejects.toThrow(/couldn't find this email/);
    await testDb.db.delete(schema.googleConnections);
    await expect(getCandidateEmail(c!.id)).rejects.toThrow(/isn't connected/);
    await expect(getCandidateEmail("00000000-0000-0000-0000-000000000000")).rejects.toThrow(/no longer exists/);
  });
});

describe("All mail", () => {
  const unread = (m: GmailMessage) => ({ ...m, labelIds: [...(m.labelIds ?? []), "UNREAD"] });
  const POSTER: GmailMessage = {
    id: "poster",
    threadId: "t-poster",
    internalDate: String(now.getTime() - 7_200_000),
    labelIds: ["INBOX", "UNREAD"],
    snippet: "Join us &amp; bring friends",
    payload: {
      mimeType: "multipart/mixed",
      headers: [
        { name: "Subject", value: "Cultural night" },
        { name: "From", value: '"Cultural Society" <cult@pilani.bits-pilani.ac.in>' },
      ],
      parts: [
        { mimeType: "text/html", body: { data: b64('<p>Join us!</p><img src="cid:poster1"><img src="https://x.example/track.gif" width="1" height="1">') } },
        { mimeType: "image/png", filename: "poster.png", headers: [{ name: "Content-ID", value: "<poster1>" }], body: { attachmentId: "a1", size: 9000 } },
        { mimeType: "application/pdf", filename: "Schedule.pdf", headers: [{ name: "Content-Disposition", value: "attachment" }], body: { attachmentId: "a2", size: 1000 } },
      ],
    },
  };

  const setScopes = (scopes: string[]) => testDb.db.update(schema.googleConnections).set({ scopes });

  it("lists every email the scan reads, newest first, with what Orbit can't show", async () => {
    await addGmailFilter({ kind: "block", matchType: "keyword", value: "quiz" });
    gmail.deliver(unread(QUIZ)); // ignored by the date finder, still listed
    gmail.deliver(POSTER);
    gmail.deliver(HACK);
    gmail.deliver(PROMO); // a sale in Promotions: not kept
    gmail.deliver(SPAM); // spam: never read
    await scanGmail(ctx);
    const list = await listEmails();
    expect(list).toHaveLength(3);
    expect(list.at(-1)!.subject).toBe("Cultural night"); // the oldest
    const poster = list.find((e) => e.gmailMessageId === "poster")!;
    expect(poster).toMatchObject({
      fromName: "Cultural Society",
      preview: "Join us & bring friends",
      unread: true,
      pictures: 1,
      mostlyPicture: true,
      attachments: [{ name: "Schedule.pdf", type: "application/pdf" }],
      gmailUrl: "https://mail.google.com/mail/?authuser=me%40gmail.com#all/t-poster",
    });
    expect(list.find((e) => e.gmailMessageId === "h1")).toMatchObject({ unread: false, hasSuggestion: true, attachments: [], pictures: 0 });
    expect(list.find((e) => e.gmailMessageId === "q1")).toMatchObject({ unread: true, hasSuggestion: false });
    expect(await countUnreadEmails()).toBe(2);
  });

  it("Add to Orbit starts from the date found in the email, and clears its suggestion", async () => {
    gmail.deliver(HACK);
    await scanGmail(ctx);
    const drafts = await emailDraft("h1", ctx);
    expect(drafts).toHaveLength(1); // the waiting suggestion; reading the email again finds the same date
    const [draft] = drafts;
    expect(draft).toMatchObject({ type: "task", date: "2026-11-30", time: "23:59", fromSuggestion: true });
    const [item] = await addFromEmail({ messageId: "h1", fields: [{ ...draft!, title: "HackBITS registration", priority: 1 }] }, ctx);
    expect(item).toMatchObject({ title: "HackBITS registration", type: "task", priority: 1, source: "gmail", sourceRef: "h1" });
    expect(local(item!.dueAt)).toBe("2026-11-30 23:59");
    expect(item!.links).toEqual([{ url: (await listEmails())[0]!.gmailUrl, label: "Email" }]);
    expect(item!.notes).toContain("HackBITS registrations open");
    expect(await countPending()).toBe(0);
    expect((await listEmails())[0]).toMatchObject({ hasSuggestion: false });
  });

  it("Add to Orbit works for an email without a date: an undated task, or an event once given a date", async () => {
    gmail.deliver(POSTER);
    await scanGmail(ctx);
    const [draft, ...more] = await emailDraft("poster", ctx);
    expect(more).toEqual([]);
    expect(draft).toMatchObject({ title: "Cultural night", type: "task", date: "", time: "", areaId: null, fromSuggestion: false });
    const [task] = await addFromEmail({ messageId: "poster", fields: [draft!] }, ctx);
    expect(task).toMatchObject({ title: "Cultural night", dueAt: null, startAt: null, allDay: false });

    await expect(addFromEmail({ messageId: "poster", fields: [{ ...draft!, type: "event" }] }, ctx)).rejects.toThrow(/event needs a date/);
    const [event] = await addFromEmail(
      { messageId: "poster", fields: [{ ...draft!, type: "event", date: "2026-11-28", time: "19:00", endTime: "22:00" }] },
      ctx,
    );
    expect([local(event!.startAt), local(event!.endAt)]).toEqual(["2026-11-28 19:00", "2026-11-28 22:00"]);
    await expect(emailDraft("nope", ctx)).rejects.toThrow(/isn't in Orbit/);
  });

  const CFP = message(
    "cfp",
    "Call for Papers: ISDD 2027 (Feb 5–7, 2027)",
    "Important dates:\nAbstract submission: Dec 20, 2026\nFull paper submission – Jan 15\nCamera ready: 25 Jan 2027",
    "ISDD <isdd@pilani.bits-pilani.ac.in>",
  );

  it("several dates in one email: a card each in Add to Orbit, added together", async () => {
    gmail.deliver(CFP);
    await scanGmail(ctx);
    const drafts = await emailDraft("cfp", ctx);
    expect(drafts.map((d) => [d.type, d.date])).toEqual([
      ["task", "2026-12-20"],
      ["task", "2027-01-15"],
      ["task", "2027-01-25"],
      ["event", "2027-02-05"],
    ]);
    // Each card edited on its own; one removed; all added in one go.
    const fields = drafts.slice(0, 3).map((d, i) => ({ ...d, title: `ISDD step ${i + 1}`, priority: i + 1 }));
    // A mistake in any card adds nothing.
    await expect(addFromEmail({ messageId: "cfp", fields: [...fields, { ...drafts[3]!, date: "" }] }, ctx)).rejects.toThrow(/event needs a date/);
    expect(await countPending()).toBe(4);
    const added = await addFromEmail({ messageId: "cfp", fields }, ctx);
    expect(added.map((i) => [i.title, i.priority, local(i.dueAt)])).toEqual([
      ["ISDD step 1", 1, "2026-12-20 00:00"],
      ["ISDD step 2", 2, "2027-01-15 00:00"],
      ["ISDD step 3", 3, "2027-01-25 00:00"],
    ]);
    expect(await countPending()).toBe(0);
  });

  it("Add all in Suggestions: each card as found or with its own edits", async () => {
    gmail.deliver(CFP);
    await scanGmail(ctx);
    const found = await listCandidates();
    expect(found).toHaveLength(4);
    const [abstract, paper, ...rest] = found;
    await expect(approveCandidates([{ id: abstract!.id }, { id: paper!.id, edits: { title: "Full paper", type: "event", date: "", areaId: null } }], ctx)).rejects.toThrow(/Full paper/);
    expect(await countPending()).toBe(4); // nothing added
    const items = await approveCandidates(
      [{ id: abstract!.id }, { id: paper!.id, edits: { title: "Full paper", type: "task", date: "2027-01-14", time: "23:59", areaId: null, priority: 1 } }, ...rest.map((c) => ({ id: c.id }))],
      ctx,
    );
    expect(items.map((i) => i.title)).toEqual([abstract!.title, "Full paper", rest[0]!.title, rest[1]!.title]);
    expect(local(items[1]!.dueAt)).toBe("2027-01-14 23:59");
    expect(await countPending()).toBe(0);
  });

  it("opening an email marks it read in Orbit and in Gmail; Mark unread puts it back", async () => {
    await setScopes(["https://www.googleapis.com/auth/gmail.modify"]);
    gmail.deliver(unread(QUIZ));
    await scanGmail(ctx);
    const opened = await openEmail("q1");
    expect(opened).toMatchObject({ subject: "DBMS Quiz 2", inGmail: true });
    expect(gmail.modified).toEqual(["q1:read"]);
    expect(await countUnreadEmails()).toBe(0);

    await openEmail("q1"); // already read: Gmail isn't touched again
    expect(gmail.modified).toEqual(["q1:read"]);

    expect(await setEmailUnread("q1", true)).toEqual({ inGmail: true });
    expect(gmail.box.get("q1")!.labelIds).toContain("UNREAD");
    expect(await countUnreadEmails()).toBe(1);
  });

  it("without the newer Gmail permission, read/unread changes stay in Orbit", async () => {
    await setScopes(["https://www.googleapis.com/auth/gmail.readonly"]);
    gmail.deliver(unread(QUIZ));
    await scanGmail(ctx);
    expect(await openEmail("q1")).toMatchObject({ inGmail: false });
    expect(gmail.modified).toEqual([]);
    expect(await countUnreadEmails()).toBe(0);
  });

  it("follows emails read in Gmail itself, and forgets emails older than the keep window", async () => {
    gmail.deliver(unread(QUIZ));
    await scanGmail(ctx);
    expect(await countUnreadEmails()).toBe(1);
    gmail.readInGmail("q1");
    await scanGmail(ctx);
    expect(await countUnreadEmails()).toBe(0);

    const later = new Date(now.getTime() + (EMAIL_KEEP_DAYS + 1) * 86_400_000);
    await scanGmail({ now: later });
    expect(await listEmails()).toEqual([]);
  });

  const daysAgo = (id: string, days: number) => ({ ...message(id, `Note from ${days} days ago`, "No dates."), internalDate: String(now.getTime() - days * 86_400_000) });

  it("back-fills older mail a batch at a time, back to the keep window, then stops", async () => {
    for (const d of [2, 10, 30, 59, 70]) gmail.deliver(daysAgo(`old${d}`, d));
    const first = await backfillEmails(ctx);
    expect(first).toMatchObject({ done: false });
    expect((await listEmails()).map((e) => e.gmailMessageId)).toEqual(["old2", "old10", "old30", "old59"]); // not the 70-day one
    expect(await backfillEmails(ctx)).toEqual({ read: 0, done: true });
    expect(await backfillEmails(ctx)).toBeNull(); // finished: no more Gmail calls
    const conn = (await testDb.db.select().from(schema.googleConnections))[0]!;
    expect(conn.gmailBackfillDone).toBe(true);
  });

  it("back-fill starts below what the scan already has, and pages through All mail", async () => {
    for (let d = 1; d <= 5; d++) gmail.deliver(daysAgo(`n${d}`, d));
    await testDb.db.insert(schema.emails).values({
      gmailMessageId: "n1",
      gmailThreadId: "t-n1",
      subject: "Note from 1 days ago",
      fromName: "Prof",
      fromEmail: "prof@pilani.bits-pilani.ac.in",
      sentAt: new Date(now.getTime() - 86_400_000),
    });
    gmail.reads = 0;
    await backfillEmails(ctx);
    expect(gmail.reads).toBe(4); // n2–n5 only

    const page1 = await listEmails({ limit: 2 });
    expect(page1.map((e) => e.gmailMessageId)).toEqual(["n1", "n2"]);
    const page2 = await listEmails({ limit: 2, before: { sentAt: page1[1]!.sentAt, id: page1[1]!.id } });
    expect(page2.map((e) => e.gmailMessageId)).toEqual(["n3", "n4"]);
    const page3 = await listEmails({ limit: 2, before: { sentAt: page2[1]!.sentAt, id: page2[1]!.id } });
    expect(page3.map((e) => e.gmailMessageId)).toEqual(["n5"]);
  });
});
