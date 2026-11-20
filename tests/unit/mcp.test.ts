import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveRepeat, resolveWhen } from "@/lib/mcp/when";
import { localParts } from "@/lib/time";
import { createApiToken, listApiTokens, revokeApiToken, verifyApiToken } from "@/server/services/api-tokens";
import { createTestDb } from "../helpers/db";

// Thursday 19 Nov 2026, 10:00 IST.
const now = new Date("2026-11-19T04:30:00Z");
const local = (d: Date) => {
  const p = localParts(d);
  return `${p.date} ${p.time}`;
};

describe("resolveWhen (dates from Claude)", () => {
  it("reads natural language in India time", () => {
    const fri = resolveWhen("next friday 5pm", now)!;
    expect(local(fri.start)).toBe("2026-11-27 17:00");
    expect(fri.allDay).toBe(false);
    expect(resolveWhen("tomorrow", now)).toMatchObject({ allDay: true });
    expect(local(resolveWhen("tomorrow", now)!.start)).toBe("2026-11-20 00:00");
  });

  it("reads ranges as start and end", () => {
    const lab = resolveWhen("tomorrow 2-4pm", now)!;
    expect(local(lab.start)).toBe("2026-11-20 14:00");
    expect(local(lab.end!)).toBe("2026-11-20 16:00");
    expect(lab.isRange).toBe(true);
  });

  it("reads ISO dates, local and zoned times", () => {
    expect(resolveWhen("2026-12-03", now)).toMatchObject({ allDay: true });
    expect(local(resolveWhen("2026-12-03T09:30", now)!.start)).toBe("2026-12-03 09:30");
    expect(resolveWhen("2026-12-03T04:00:00Z", now)!.start.toISOString()).toBe("2026-12-03T04:00:00.000Z");
  });

  it("returns null for nonsense", () => {
    expect(resolveWhen("blorp", now)).toBeNull();
    expect(resolveWhen("  ", now)).toBeNull();
  });
});

describe("resolveRepeat", () => {
  it("accepts phrases and raw rules", () => {
    expect(resolveRepeat("every monday", now)).toBe("FREQ=WEEKLY;INTERVAL=1;BYDAY=MO");
    expect(resolveRepeat("FREQ=DAILY", now)).toBe("FREQ=DAILY");
    expect(resolveRepeat("whenever", now)).toBeNull();
  });
});

describe("personal access tokens", () => {
  let testDb: Awaited<ReturnType<typeof createTestDb>>;
  beforeAll(async () => {
    testDb = await createTestDb();
  }, 60_000);
  afterAll(async () => testDb.close());

  it("shows the token once, stores only a hash, and stops working when revoked", async () => {
    const created = await createApiToken({ name: "Claude Code" });
    expect(created.token).toMatch(/^orbit_[\w-]{43}$/);
    const [listed] = await listApiTokens();
    expect(listed).toMatchObject({ name: "Claude Code", displayPrefix: created.token.slice(0, 12) });
    expect(JSON.stringify(await testDb.db.select().from((await import("@/server/db")).schema.apiTokens))).not.toContain(created.token);

    expect(await verifyApiToken(created.token)).not.toBeNull();
    expect(await verifyApiToken(`${created.token}x`)).toBeNull();
    expect(await verifyApiToken("not_a_token")).toBeNull();

    await revokeApiToken(created.id);
    expect(await verifyApiToken(created.token)).toBeNull();
    expect(await listApiTokens()).toEqual([]);
    await expect(revokeApiToken(created.id)).rejects.toThrow(/already revoked/);
    await expect(createApiToken({ name: " " })).rejects.toThrow(/name/);
  });
});
