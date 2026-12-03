import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { GmailMessage, ParsedEmail } from "@/lib/gmail/message";
import { localParts } from "@/lib/time";
import { schema } from "@/server/db";
import { assertAllowedGmailCall, GMAIL_SCOPES, restGmailClient, type GmailClient } from "@/server/integrations/google";
import { listCandidates } from "@/server/services/candidates";
import type { ServiceContext } from "@/server/services/context";
import { scanGmail } from "@/server/services/gmail";
import { createItem } from "@/server/services/items";
import { buildPrompt, extractWithLlm, toCandidates, type LlmCaller, type LlmOutput } from "@/server/services/llm-extractor";
import { runDailyReminders } from "@/server/services/reminders";
import { updateSettings } from "@/server/services/settings";
import { createTestDb } from "../helpers/db";

Object.assign(process.env, {
  DATABASE_URL: "postgres://test:test@localhost:5432/test",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
  GOOGLE_CLIENT_ID: "id",
  GOOGLE_CLIENT_SECRET: "secret",
  ALLOWED_EMAILS: "me@example.com",
  GMAIL_LLM_DAILY_CAP: "2",
});

// Friday 20 Nov 2026, 10:00 IST.
const now = new Date("2026-11-20T04:30:00Z");
const ctx: ServiceContext = { now, source: "manual" };
const AREAS = ["academics", "hackathons", "internships"];
const local = (d: Date | null) => (d ? `${localParts(d).date} ${localParts(d).time}` : null);
const email: ParsedEmail = {
  id: "m1",
  threadId: "t1",
  subject: "Viva schedule",
  from: "Prof <prof@pilani.bits-pilani.ac.in>",
  fromEmail: "prof@pilani.bits-pilani.ac.in",
  date: now,
  text: "Dear all,\nYour project viva is on Tuesday at 3 pm in the CS lab.\nRegards",
};

describe("AI extractor output handling", () => {
  const out = (c: Partial<LlmOutput["candidates"][number]>): LlmOutput => ({
    candidates: [
      { type: "event", title: "Project viva", start: "2026-11-24T15:00", end: null, area: "academics", confidence: 0.9, snippet: "Your project viva is on Tuesday at 3 pm in the CS lab.", ...c },
    ],
  });

  it("maps to the same candidate shape, in India time", () => {
    const [c] = toCandidates(out({}), email, { now, areaSlugs: AREAS });
    expect(c).toMatchObject({ type: "event", title: "Project viva", allDay: false, areaSlug: "academics", confidence: 0.9 });
    expect(local(c!.startAt)).toBe("2026-11-24 15:00");
  });

  it("drops past dates, unknown areas, and trusts invented snippets less", () => {
    expect(toCandidates(out({ start: "2026-11-10" }), email, { now, areaSlugs: AREAS })).toEqual([]);
    const [c] = toCandidates(out({ area: "nonsense", snippet: "Something the email never said" }), email, { now, areaSlugs: AREAS });
    expect(c!.areaSlug).toBeNull();
    expect(c!.confidence).toBe(0.6);
  });

  it("gives the model today's date, the sent date and the allowed areas", () => {
    const { system, user } = buildPrompt(email, { now, areaSlugs: AREAS });
    expect(system).toContain("Today is 2026-11-20 (Friday)");
    expect(system).toContain("academics, hackathons, internships");
    expect(user).toContain("Sent: 2026-11-20 10:00");
    expect(user).toContain("Subject: Viva schedule");
  });
});

let testDb: Awaited<ReturnType<typeof createTestDb>>;
const hooks = globalThis as { __orbitLlm?: LlmCaller; __orbitGmailClient?: GmailClient };
let llmCalls: number;

class FakeGmail implements GmailClient {
  constructor(private box: GmailMessage[]) {}
  async getProfile() {
    return { emailAddress: "me@gmail.com", historyId: "1" };
  }
  async listHistory() {
    return { added: [], historyId: "1" };
  }
  async listMessages() {
    return this.box.map((m) => ({ id: m.id, threadId: m.threadId }));
  }
  async getMessage(id: string) {
    return this.box.find((m) => m.id === id)!;
  }
  async setUnread() {}
}

const msg = (id: string, subject: string, body: string): GmailMessage => ({
  id,
  threadId: `t-${id}`,
  internalDate: String(now.getTime()),
  labelIds: ["INBOX"],
  payload: {
    mimeType: "text/plain",
    headers: [
      { name: "Subject", value: subject },
      { name: "From", value: "Prof <prof@pilani.bits-pilani.ac.in>" },
    ],
    body: { data: Buffer.from(body).toString("base64url") },
  },
});

beforeAll(async () => {
  testDb = await createTestDb();
}, 60_000);
afterAll(async () => {
  hooks.__orbitLlm = undefined;
  hooks.__orbitGmailClient = undefined;
  await testDb.close();
});
beforeEach(async () => {
  await testDb.db.delete(schema.candidates);
  await testDb.db.delete(schema.items);
  await testDb.db.delete(schema.llmUsage);
  await testDb.db.delete(schema.reminderRuns);
  await testDb.db.delete(schema.googleConnections);
  await testDb.db.insert(schema.googleConnections).values({
    purpose: "gmail",
    googleEmail: "me@gmail.com",
    refreshTokenEnc: "v1.unused",
    scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
  });
  await updateSettings({ llmExtractorEnabled: true, channelPush: false, reminderTime: "09:00" });
  llmCalls = 0;
  hooks.__orbitLlm = async () => {
    llmCalls++;
    return {
      candidates: [
        { type: "event", title: "Project viva", start: "2026-11-24T15:00", end: null, area: "academics", confidence: 0.9, snippet: "Your project viva is on Tuesday at 3 pm in the CS lab." },
      ],
    };
  };
});

describe("AI extractor in scans", () => {
  it("is used when switched on, within the daily cap, then the free extractor takes over", async () => {
    hooks.__orbitGmailClient = new FakeGmail([
      msg("a", "Viva", email.text),
      msg("b", "Viva again", email.text),
      msg("c", "DBMS Quiz 2", "Quiz 2 will be held on 27 Nov 2026 at 5:30 PM in F102."),
    ]);
    await scanGmail(ctx);
    expect(llmCalls).toBe(2); // the cap
    const inbox = await listCandidates();
    expect(inbox.map((c) => c.extractor).sort()).toEqual(["heuristic", "llm"]); // the 2nd viva was a duplicate of the 1st
    expect(inbox.find((c) => c.extractor === "heuristic")?.title).toBe("DBMS Quiz 2");
  });

  it("falls back when switched off, refused or failing", async () => {
    await updateSettings({ llmExtractorEnabled: false });
    expect(await extractWithLlm(email, { now, areaSlugs: AREAS })).toBeNull();
    await updateSettings({ llmExtractorEnabled: true });
    hooks.__orbitLlm = async () => null;
    expect(await extractWithLlm(email, { now, areaSlugs: AREAS })).toBeNull();
    hooks.__orbitLlm = async () => {
      throw new Error("overloaded");
    };
    expect(await extractWithLlm(email, { now, areaSlugs: AREAS })).toBeNull();
  });
});

describe("Orbit never sends email", () => {
  it("asks for read + modify (for read/unread) and nothing that's only about sending", () => {
    expect(GMAIL_SCOPES).toEqual(["openid", "email", "https://www.googleapis.com/auth/gmail.modify"]);
    expect(GMAIL_SCOPES.some((s) => /send|compose|mail\.google\.com/.test(s))).toBe(false);
  });

  it("the Gmail client allows reads and the UNREAD label, and refuses everything else", () => {
    expect(() => assertAllowedGmailCall("GET", "/messages/abc?format=full")).not.toThrow();
    expect(() => assertAllowedGmailCall("POST", "/messages/abc/modify", { removeLabelIds: ["UNREAD"] })).not.toThrow();
    expect(() => assertAllowedGmailCall("POST", "/messages/abc/modify", { addLabelIds: ["UNREAD"] })).not.toThrow();
    const refused: [string, string, unknown?][] = [
      ["POST", "/messages/send", { raw: "x" }],
      ["POST", "/drafts", { message: {} }],
      ["POST", "/drafts/send", {}],
      ["GET", "/drafts"],
      ["POST", "/messages/abc/trash"],
      ["DELETE", "/messages/abc"],
      ["POST", "/messages/batchDelete", { ids: ["abc"] }],
      ["POST", "/messages/abc/modify", { addLabelIds: ["TRASH"] }],
      ["POST", "/messages/abc/modify", { removeLabelIds: ["INBOX"] }],
      ["POST", "/messages/abc/modify", { addLabelIds: ["UNREAD", "STARRED"] }],
      ["POST", "/messages/abc/modify", { addLabelIds: ["UNREAD"], removeLabelIds: ["INBOX"] }],
      ["POST", "/messages/import", {}],
      ["PUT", "/settings/forwardingAddresses", {}],
    ];
    for (const [method, path, body] of refused) expect(() => assertAllowedGmailCall(method, path, body), `${method} ${path}`).toThrow(/only reads/);
  });

  it("only ever makes GET requests to Gmail during a scan with finds and a reminder run", async () => {
    const methods: string[] = [];
    const realFetch = globalThis.fetch;
    const box = [msg("a", "Viva", email.text)];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      methods.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`);
      const json = url.includes("/profile")
        ? { emailAddress: "me@gmail.com", historyId: "1" }
        : url.includes("/messages/a")
          ? box[0]
          : { messages: [{ id: "a", threadId: "t-a" }] };
      return new Response(JSON.stringify(json), { status: 200 });
    }) as typeof fetch;
    try {
      hooks.__orbitGmailClient = restGmailClient(async () => "token");
      await updateSettings({ channelPush: false });
      const result = await scanGmail(ctx);
      expect(result?.found).toBeGreaterThan(0);
      await createItem({ type: "task", title: "Lab report", dueAt: new Date("2026-11-21T11:30:00Z") }, ctx);
      await runDailyReminders({ now: new Date("2026-11-21T03:40:00Z") });
    } finally {
      globalThis.fetch = realFetch;
    }
    expect(methods.length).toBeGreaterThan(0);
    expect(methods.every((m) => m.startsWith("GET "))).toBe(true);
    expect(methods.some((m) => /send|drafts/.test(m))).toBe(false);
  });
});
