import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { schema } from "@/server/db";
import type { PushPayload, PushSender, PushTarget } from "@/server/integrations/push";
import type { ServiceContext } from "@/server/services/context";
import { createItem, deleteItem, setStatus, snoozeItem } from "@/server/services/items";
import { getItemReminders, runDailyReminders, setItemReminders } from "@/server/services/reminders";
import { stopRepeating } from "@/server/services/series";
import { updateSettings } from "@/server/services/settings";
import { purgeDeleted } from "@/server/services/tick";
import { createTestDb } from "../helpers/db";

Object.assign(process.env, {
  DATABASE_URL: "postgres://test:test@localhost:5432/test",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
  GOOGLE_CLIENT_ID: "id",
  GOOGLE_CLIENT_SECRET: "secret",
  ALLOWED_EMAILS: "me@example.com",
});

const ist = (iso: string) => new Date(`${iso}+05:30`);
// Created Fri 20 Nov 2026, 10:00 IST.
const created: ServiceContext = { now: ist("2026-11-20T10:00:00"), source: "manual" };
const at = (iso: string) => ({ now: ist(iso) });

let testDb: Awaited<ReturnType<typeof createTestDb>>;
let sent: { target: PushTarget; payload: PushPayload }[];
let status: number;
const hooks = globalThis as { __orbitPushSender?: PushSender };

beforeAll(async () => {
  testDb = await createTestDb();
}, 60_000);
afterAll(async () => {
  hooks.__orbitPushSender = undefined;
  await testDb.close();
});
beforeEach(async () => {
  await testDb.db.delete(schema.items);
  await testDb.db.delete(schema.reminderRuns);
  await testDb.db.delete(schema.pushSubscriptions);
  await updateSettings({ reminderTime: "09:00", remindersCombined: true, channelPush: true });
  sent = [];
  status = 201;
  hooks.__orbitPushSender = async (target, payload) => {
    sent.push({ target, payload });
    return status;
  };
  await testDb.db.insert(schema.pushSubscriptions).values([
    { endpoint: "https://push.example/phone", p256dh: "p", auth: "a", deviceLabel: "Chrome on Android" },
    { endpoint: "https://push.example/laptop", p256dh: "p", auth: "a", deviceLabel: "Chrome on Windows" },
  ]);
});

/** A task created on 20 Nov, due `days` later at 23:59 IST. */
const taskDueIn = (title: string, days: number) =>
  createItem({ type: "task", title, dueAt: new Date(ist("2026-11-20T23:59:00").getTime() + days * 86_400_000) }, created);

describe("daily reminder run", () => {
  it("waits for the reminder time", async () => {
    await taskDueIn("Essay", 3);
    expect(await runDailyReminders(at("2026-11-21T08:59:00"))).toEqual({ status: "not_yet" });
    expect(sent).toHaveLength(0);
  });

  it("sends one combined notification per day, to every device, exactly once", async () => {
    await taskDueIn("DBMS assignment", 3); // daily: reminds on 21 Nov
    await taskDueIn("Hackathon reg", 1); // reminds on 21 Nov (due day)
    await taskDueIn("Thesis", 20); // first reminder 25 Nov — not today
    const result = await runDailyReminders(at("2026-11-21T09:05:00"));
    expect(result).toMatchObject({ status: "done", items: 2, messages: 1, delivered: 2 });
    expect(sent).toHaveLength(2);
    expect(sent[0]!.payload.title).toBe("Orbit: 2 reminders");
    expect(sent[0]!.payload.body).toBe("Hackathon reg — due today 23:59 · DBMS assignment — 2 days");
    expect(sent[0]!.payload.url).toBe("/today");

    // Later ticks the same day do nothing.
    expect(await runDailyReminders(at("2026-11-21T09:20:00"))).toEqual({ status: "already_done" });
    expect(await runDailyReminders(at("2026-11-21T21:00:00"))).toEqual({ status: "already_done" });
    expect(sent).toHaveLength(2);
    const log = await testDb.db.select().from(schema.reminderLog);
    expect(log).toHaveLength(2);
  });

  it("one per item when combining is off, with the item attached for the action buttons", async () => {
    await updateSettings({ remindersCombined: false });
    const a = await taskDueIn("A", 2);
    await taskDueIn("B", 2);
    const result = await runDailyReminders(at("2026-11-21T10:00:00"));
    expect(result).toMatchObject({ messages: 2 });
    expect(sent.map((s) => s.payload.itemId)).toContain(a.id);
    expect(sent.find((s) => s.payload.itemId === a.id)?.payload.url).toBe(`/today?item=${a.id}`);
  });

  it("skips finished, snoozed, deleted and undated items, and series templates", async () => {
    const done = await taskDueIn("Done one", 2);
    await setStatus({ id: done.id, status: "done" }, created);
    const snoozed = await taskDueIn("Snoozed", 2);
    await snoozeItem({ id: snoozed.id, until: "2026-11-22" }, created);
    const gone = await taskDueIn("Gone", 2);
    await deleteItem(gone.id, created);
    await createItem({ type: "task", title: "Someday" }, created);
    await createItem({ type: "event", title: "Lab", startAt: ist("2026-11-21T14:00:00"), rrule: "FREQ=WEEKLY;BYDAY=SA" }, created);

    const result = await runDailyReminders(at("2026-11-21T09:30:00"));
    // Only the lab occurrence on 21 Nov (an event, starting today).
    expect(result).toMatchObject({ items: 1 });
    expect(sent[0]!.payload).toMatchObject({ title: "Lab", body: "Starts today 14:00" });
  });

  it("keeps reminding daily once a task is overdue", async () => {
    await taskDueIn("Late report", 1);
    const result = await runDailyReminders(at("2026-11-25T09:00:00"));
    expect(result).toMatchObject({ items: 1 });
    expect(sent[0]!.payload.body).toBe("Overdue 4 days"); // due 21 Nov, now 25 Nov
  });

  it("retries later when no device accepts it, and removes dead devices", async () => {
    await taskDueIn("Essay", 2);
    status = 500;
    expect(await runDailyReminders(at("2026-11-21T09:00:00"))).toMatchObject({ status: "failed", delivered: 0 });
    expect(await testDb.db.select().from(schema.reminderLog)).toHaveLength(0);

    status = 201;
    expect(await runDailyReminders(at("2026-11-21T09:15:00"))).toMatchObject({ status: "done", delivered: 2 });

    // Next day the phone's subscription has expired (410): it's dropped, the laptop still gets it.
    hooks.__orbitPushSender = async (target, payload) => {
      sent.push({ target, payload });
      return target.endpoint.endsWith("phone") ? 410 : 201;
    };
    expect(await runDailyReminders(at("2026-11-22T09:00:00"))).toMatchObject({ status: "done", delivered: 1 });
    expect(await testDb.db.select().from(schema.pushSubscriptions)).toHaveLength(1);
  });

  it("finishes quietly when nothing is due or no device is set up", async () => {
    expect(await runDailyReminders(at("2026-11-21T09:00:00"))).toMatchObject({ status: "done", items: 0, messages: 0 });
    await testDb.db.delete(schema.pushSubscriptions);
    await testDb.db.delete(schema.reminderRuns);
    await taskDueIn("Essay", 2);
    const r = await runDailyReminders(at("2026-11-21T09:00:00"));
    expect(r).toMatchObject({ status: "done", delivered: 0 });
    expect(r.status === "done" && r.note).toMatch(/No devices/);
  });

  it("takes over a run that crashed, but not one still in progress", async () => {
    await taskDueIn("Essay", 2);
    await testDb.db.insert(schema.reminderRuns).values({ localDate: "2026-11-21", status: "running", startedAt: ist("2026-11-21T09:00:00") });
    expect(await runDailyReminders(at("2026-11-21T09:05:00"))).toEqual({ status: "in_progress" });
    expect(await runDailyReminders(at("2026-11-21T09:30:00"))).toMatchObject({ status: "done" });
  });

  it("respects the push channel switch", async () => {
    await updateSettings({ channelPush: false });
    await taskDueIn("Essay", 2);
    expect(await runDailyReminders(at("2026-11-21T09:00:00"))).toMatchObject({ status: "done", messages: 0 });
    expect(sent).toHaveLength(0);
  });
});

describe("per-item reminder choices", () => {
  it("custom days, daily-from and off change what's upcoming", async () => {
    const item = await taskDueIn("Project", 20); // due 10 Dec
    expect((await getItemReminders(item.id, created)).upcoming.slice(0, 3)).toEqual(["2026-11-25", "2026-11-30", "2026-12-05"]);

    const custom = await setItemReminders({ id: item.id, mode: "custom", daysBefore: [1, 7, 7] }, created);
    expect(custom.upcoming.slice(0, 3)).toEqual(["2026-12-03", "2026-12-09", "2026-12-10"]);
    expect((await getItemReminders(item.id, created)).config).toEqual({ daysBefore: [7, 1] });

    const daily = await setItemReminders({ id: item.id, mode: "daily_from", daysBefore: 2 }, created);
    expect(daily.upcoming.slice(0, 3)).toEqual(["2026-12-08", "2026-12-09", "2026-12-10"]);

    const off = await setItemReminders({ id: item.id, mode: "off" }, created);
    expect(off.upcoming).toEqual([]);
    expect(await runDailyReminders(at("2026-12-08T09:00:00"))).toMatchObject({ items: 0 });
  });

  it("rejects nonsense", async () => {
    const item = await taskDueIn("Project", 20);
    await expect(setItemReminders({ id: item.id, mode: "custom", daysBefore: [] }, created)).rejects.toThrow(/at least one/);
  });
});

describe("purge", () => {
  it("removes old deleted items but keeps finished occurrences of a stopped series", async () => {
    const first = await createItem(
      { type: "event", title: "Lab", startAt: ist("2026-11-21T14:00:00"), rrule: "FREQ=WEEKLY;BYDAY=SA" },
      created,
    );
    await setStatus({ id: first.id, status: "done" }, created);
    await stopRepeating(first.id, created);
    const old = await taskDueIn("Old", 2);
    await deleteItem(old.id, created);

    expect(await purgeDeleted(at("2026-11-25T09:00:00"))).toEqual({ purged: 0 });
    const result = await purgeDeleted(at("2027-01-05T09:00:00"));
    expect(result.purged).toBeGreaterThan(1); // the old task, the template, later occurrences
    const kept = await testDb.db.select().from(schema.items).where(eq(schema.items.id, first.id));
    expect(kept).toHaveLength(1);
    expect(kept[0]!.seriesId).toBeNull();
  });
});
