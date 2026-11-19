import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { GcalEventBody } from "@/lib/gcal/event";
import { schema } from "@/server/db";
import { GoogleApiError, GoogleAuthRevokedError, type CalendarClient } from "@/server/integrations/google";
import { ensureCalendar, markAllEventsDirty, syncDirty } from "@/server/services/calendar-sync";
import type { ServiceContext } from "@/server/services/context";
import { createItem, deleteItem, restoreItem, setStatus, updateItem } from "@/server/services/items";
import { stopRepeating } from "@/server/services/series";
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

// Thursday 19 Nov 2026, 10:00 IST.
const now = new Date("2026-11-19T04:30:00Z");
const ctx: ServiceContext = { now, source: "manual" };
const ist = (iso: string) => new Date(`${iso}+05:30`);

/** In-memory stand-in for the Calendar API. */
class FakeCalendar implements CalendarClient {
  events = new Map<string, GcalEventBody & { calendarId: string }>();
  calendars = [{ id: "primary@example.com", summary: "Me", accessRole: "owner", primary: true }];
  calls: string[] = [];
  failNext: Error | null = null;
  private seq = 0;

  private maybeFail() {
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      throw e;
    }
  }
  async listCalendars() {
    return this.calendars;
  }
  async createCalendar(summary: string) {
    const c = { id: `cal-${summary}`, summary, accessRole: "owner", primary: false };
    this.calendars.push(c);
    return c;
  }
  async insertEvent(calendarId: string, body: GcalEventBody) {
    this.calls.push("insert");
    this.maybeFail();
    const id = `evt${++this.seq}`;
    this.events.set(id, { ...body, calendarId });
    return { id, etag: `"${this.seq}"` };
  }
  async updateEvent(calendarId: string, eventId: string, body: GcalEventBody) {
    this.calls.push("update");
    this.maybeFail();
    if (!this.events.has(eventId)) throw new GoogleApiError(404, "Not Found");
    this.events.set(eventId, { ...body, calendarId });
    return { id: eventId, etag: `"u${++this.seq}"` };
  }
  async deleteEvent(_calendarId: string, eventId: string) {
    this.calls.push("delete");
    this.maybeFail();
    this.events.delete(eventId);
  }
}

let testDb: Awaited<ReturnType<typeof createTestDb>>;
let fake: FakeCalendar;
const hooks = globalThis as { __orbitCalendarClient?: CalendarClient };

async function connect() {
  await testDb.db.insert(schema.googleConnections).values({
    purpose: "calendar",
    googleEmail: "me@gmail.com",
    refreshTokenEnc: "v1.unused",
  });
  await ensureCalendar();
}

const row = async (id: string) => (await testDb.db.select().from(schema.items).where(eq(schema.items.id, id)))[0]!;

beforeAll(async () => {
  testDb = await createTestDb();
}, 60_000);
afterAll(async () => {
  hooks.__orbitCalendarClient = undefined;
  await testDb.close();
});
beforeEach(async () => {
  await testDb.db.delete(schema.items);
  await testDb.db.delete(schema.googleConnections);
  await updateSettings({ gcalPopups: false });
  fake = new FakeCalendar();
  hooks.__orbitCalendarClient = fake;
});

const task = (title: string, due = ist("2026-11-27T23:59:00")) =>
  createItem({ type: "task", title, dueAt: due }, ctx);

describe("calendar sync", () => {
  it("does nothing until Google Calendar is connected", async () => {
    const item = await task("Essay");
    expect(fake.calls).toEqual([]);
    expect(item.gcalSyncStatus).toBe("none");
  });

  it("creates the Orbit calendar once and reuses it on reconnect", async () => {
    await connect();
    expect(fake.calendars.filter((c) => c.summary === "Orbit")).toHaveLength(1);
    await testDb.db.update(schema.googleConnections).set({ calendarId: null });
    await ensureCalendar();
    expect(fake.calendars.filter((c) => c.summary === "Orbit")).toHaveLength(1);
  });

  it("follows create, edit, complete, delete and undo", async () => {
    await connect();
    const item = await task("Essay");
    let r = await row(item.id);
    expect(r.gcalSyncStatus).toBe("synced");
    expect(fake.events.get(r.gcalEventId!)?.summary).toBe("Due: Essay");
    expect(fake.events.get(r.gcalEventId!)?.calendarId).toBe("cal-Orbit");
    // Bookkeeping must not count as a change.
    expect(r.updatedAt.getTime()).toBe(r.gcalSyncedAt!.getTime());

    await updateItem({ id: item.id, title: "Final essay", dueAt: ist("2026-11-28T17:00:00") }, ctx);
    r = await row(item.id);
    expect(fake.events.get(r.gcalEventId!)?.summary).toBe("Due: Final essay");
    expect(fake.events.get(r.gcalEventId!)?.start).toEqual({ dateTime: "2026-11-28T11:30:00.000Z", timeZone: "Asia/Kolkata" });

    await setStatus({ id: item.id, status: "done" }, ctx);
    expect(fake.events.get(r.gcalEventId!)?.summary).toBe("✓ Due: Final essay");

    await deleteItem(item.id, ctx);
    expect(fake.events.size).toBe(0);
    expect((await row(item.id)).gcalEventId).toBeNull();

    await restoreItem(item.id, ctx);
    r = await row(item.id);
    expect(r.gcalEventId).not.toBeNull();
    expect(fake.events.size).toBe(1);
  });

  it("removes the event when the date is cleared and skips undated items", async () => {
    await connect();
    const undated = await createItem({ type: "task", title: "Someday" }, ctx);
    expect((await row(undated.id)).gcalEventId).toBeNull();
    const item = await task("Lab report");
    await updateItem({ id: item.id, dueAt: null }, ctx);
    expect(fake.events.size).toBe(0);
    expect((await row(item.id)).gcalSyncStatus).toBe("none");
  });

  it("gives each repeat its own event and removes later ones when it stops", async () => {
    await connect();
    const first = await createItem(
      { type: "event", title: "Physics lab", startAt: ist("2026-11-23T14:00:00"), endAt: ist("2026-11-23T16:00:00"), rrule: "FREQ=WEEKLY;BYDAY=MO" },
      ctx,
    );
    expect(fake.events.size).toBe(8);
    await stopRepeating(first.id, ctx);
    expect(fake.events.size).toBe(1);
  });

  it("never fails the write: errors are recorded and retried", async () => {
    await connect();
    fake.failNext = new GoogleApiError(500, "Backend Error");
    const item = await task("Quiz");
    expect(item.title).toBe("Quiz");
    let r = await row(item.id);
    expect(r.gcalSyncStatus).toBe("error");
    expect(r.gcalError).toBe("Backend Error");

    const result = await syncDirty(ctx);
    expect(result?.created).toBe(1);
    r = await row(item.id);
    expect(r.gcalSyncStatus).toBe("synced");
    expect(r.gcalError).toBeNull();
  });

  it("re-creates an event that was deleted in Google Calendar", async () => {
    await connect();
    const item = await task("Viva");
    fake.events.clear();
    await updateItem({ id: item.id, title: "Viva (room 2)" }, ctx);
    expect(fake.calls.slice(-2)).toEqual(["update", "insert"]);
    expect(fake.events.size).toBe(1);
  });

  it("parks items as pending while Google access is broken", async () => {
    await connect();
    fake.failNext = new GoogleAuthRevokedError();
    const item = await task("Project demo");
    expect((await row(item.id)).gcalSyncStatus).toBe("pending");
  });

  it("back-fills open and recent items after connecting, not old finished ones", async () => {
    const open = await task("Open one");
    const oldDone = await task("Old one", ist("2026-09-01T10:00:00"));
    await setStatus({ id: oldDone.id, status: "done" }, ctx);
    const someday = await createItem({ type: "task", title: "Someday" }, ctx);

    await connect();
    const result = await syncDirty(ctx);
    expect(result?.created).toBe(1);
    expect((await row(open.id)).gcalSyncStatus).toBe("synced");
    expect((await row(oldDone.id)).gcalEventId).toBeNull();
    expect((await row(someday.id)).gcalEventId).toBeNull();

    // Nothing left to do on a second run.
    const again = await syncDirty(ctx);
    expect(again?.created ?? 0).toBe(0);
    expect(again?.updated ?? 0).toBe(0);
  });

  it("re-pushes every event when the pop-up setting changes", async () => {
    await connect();
    const item = await task("Midsem");
    await updateSettings({ gcalPopups: true });
    await markAllEventsDirty();
    const result = await syncDirty(ctx);
    expect(result?.updated).toBe(1);
    const r = await row(item.id);
    expect(fake.events.get(r.gcalEventId!)?.reminders.overrides).toEqual([{ method: "popup", minutes: 60 }]);
  });
});
