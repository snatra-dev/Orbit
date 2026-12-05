import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { GcalEventBody, GcalEventPatch } from "@/lib/gcal/event";
import { schema } from "@/server/db";
import { GoogleApiError, GoogleAuthRevokedError, type CalendarClient, type RawEvent } from "@/server/integrations/google";
import {
  ensureCalendar,
  listGoogleEventsInRange,
  markAllEventsDirty,
  pullCalendarChanges,
  relinkCalendarEvents,
  syncDirty,
} from "@/server/services/calendar-sync";
import {
  addCalendarSuggestion,
  countCalendarSuggestions,
  dismissCalendarSuggestion,
  listCalendarSuggestions,
  refreshCalendarSuggestions,
  restoreCalendarSuggestion,
} from "@/server/services/calendar-suggestions";
import { forgetCalendarEvents } from "@/server/services/google";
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

type StoredEvent = GcalEventBody & { calendarId: string; etag: string; updated: string };

/** In-memory stand-in for the Calendar API, with a change log for incremental sync. */
class FakeCalendar implements CalendarClient {
  events = new Map<string, StoredEvent>();
  calendars = [
    { id: "primary@example.com", summary: "Me", accessRole: "owner", primary: true, selected: true },
    { id: "holidays", summary: "Holidays in India", accessRole: "reader", primary: false, selected: true },
    { id: "hidden", summary: "Hidden", accessRole: "reader", primary: false, selected: false },
  ];
  others = new Map<string, RawEvent[]>();
  calls: string[] = [];
  failNext: Error | null = null;
  expireTokens = false;
  private seq = 0;
  private log: { seq: number; id: string }[] = [];

  private maybeFail() {
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      throw e;
    }
  }
  private touch(id: string) {
    this.log.push({ seq: ++this.seq, id });
    return this.seq;
  }
  async listCalendars(minAccessRole: "reader" | "writer" = "writer") {
    return this.calendars.filter((c) => minAccessRole === "reader" || c.accessRole !== "reader");
  }
  async createCalendar(summary: string) {
    const c = { id: `cal-${summary}`, summary, accessRole: "owner", primary: false, selected: true };
    this.calendars.push(c);
    return c;
  }
  async listEvents(calendarId: string) {
    this.calls.push(`list:${calendarId}`);
    return this.others.get(calendarId) ?? [];
  }
  async listChanges(_calendarId: string, opts: { syncToken?: string | null }) {
    if (opts.syncToken && this.expireTokens) {
      this.expireTokens = false;
      throw new GoogleApiError(410, "Sync token is no longer valid");
    }
    const since = opts.syncToken ? Number(opts.syncToken.slice(1)) : 0;
    const ids = [...new Set(this.log.filter((l) => l.seq > since).map((l) => l.id))];
    const items: RawEvent[] = ids.map((id) => {
      const e = this.events.get(id);
      if (!e) return { id, status: "cancelled" };
      return {
        id,
        etag: e.etag,
        updated: e.updated,
        status: "confirmed",
        summary: e.summary,
        start: e.start,
        end: e.end,
        extendedProperties: e.extendedProperties,
      };
    });
    return { items, nextSyncToken: `t${this.seq}` };
  }
  /** The user's own events (in `others`). */
  async getEvent(calendarId: string, eventId: string) {
    this.calls.push(`get:${eventId}`);
    this.maybeFail();
    const e = this.others.get(calendarId)?.find((x) => x.id === eventId);
    if (!e) throw new GoogleApiError(404, "Not Found");
    return e;
  }
  async patchEvent(calendarId: string, eventId: string, patch: GcalEventPatch) {
    this.calls.push(`patch:${eventId}`);
    this.lastPatch = patch;
    this.maybeFail();
    const list = this.others.get(calendarId) ?? [];
    const i = list.findIndex((x) => x.id === eventId);
    if (i < 0) throw new GoogleApiError(404, "Not Found");
    const clean = (t: Record<string, string | null>) => Object.fromEntries(Object.entries(t).filter(([, v]) => v !== null));
    const e = list[i]!;
    const etag = `"p${++this.seq}"`;
    list[i] = {
      ...e,
      ...(patch.summary !== undefined ? { summary: patch.summary } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.start ? { start: clean(patch.start) } : {}),
      ...(patch.end ? { end: clean(patch.end) } : {}),
      etag,
      updated: new Date().toISOString(),
    };
    return { id: eventId, etag };
  }
  lastPatch: GcalEventPatch | null = null;
  async insertEvent(calendarId: string, body: GcalEventBody) {
    this.calls.push("insert");
    this.maybeFail();
    const id = `evt${this.seq + 1}`;
    const n = this.touch(id);
    this.events.set(id, { ...body, calendarId, etag: `"${n}"`, updated: new Date().toISOString() });
    return { id, etag: `"${n}"` };
  }
  async updateEvent(calendarId: string, eventId: string, body: GcalEventBody) {
    this.calls.push("update");
    this.maybeFail();
    if (!this.events.has(eventId)) throw new GoogleApiError(404, "Not Found");
    const n = this.touch(eventId);
    this.events.set(eventId, { ...body, calendarId, etag: `"${n}"`, updated: new Date().toISOString() });
    return { id: eventId, etag: `"${n}"` };
  }
  async deleteEvent(_calendarId: string, eventId: string) {
    this.calls.push("delete");
    this.maybeFail();
    if (this.events.delete(eventId)) this.touch(eventId);
  }
  /** Someone edits the event in Google Calendar. */
  remoteEdit(id: string, patch: Partial<GcalEventBody>, at = new Date(Date.now() + 1000)) {
    const e = this.events.get(id)!;
    const n = this.touch(id);
    this.events.set(id, { ...e, ...patch, etag: `"r${n}"`, updated: at.toISOString() });
  }
  remoteDelete(id: string) {
    this.events.delete(id);
    this.touch(id);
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
  await testDb.db.delete(schema.calendarSuggestions);
  await testDb.db.delete(schema.items);
  await testDb.db.delete(schema.googleConnections);
  await updateSettings({ gcalPopups: false, gcalImportEnabled: true, showGcalEvents: true });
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

  it("re-links existing events after a disconnect + reconnect instead of duplicating them", async () => {
    await connect();
    const a = await task("Essay");
    const b = await task("Lab report");
    const keptA = (await row(a.id)).gcalEventId!;
    // A stray second copy of a's event (e.g. from an earlier reconnect).
    await fake.insertEvent("cal-Orbit", { ...fake.events.get(keptA)! });
    await forgetCalendarEvents(); // what Disconnect does
    expect(await relinkCalendarEvents()).toBe(2);
    await syncDirty({ now });
    expect(fake.events.size).toBe(2);
    expect(fake.calls.filter((c) => c === "insert")).toHaveLength(3); // 2 originals + the stray copy only
    for (const id of [a.id, b.id]) {
      const r = await row(id);
      expect(r.gcalSyncStatus).toBe("synced");
      expect(fake.events.has(r.gcalEventId!)).toBe(true);
    }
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

describe("pull from Google Calendar", () => {
  const eventOf = async (id: string) => (await row(id)).gcalEventId!;

  it("ignores Orbit's own writes coming back", async () => {
    await connect();
    await task("Essay");
    const result = await pullCalendarChanges(ctx);
    expect(result).toMatchObject({ applied: 0, dropped: 0 });
    expect(result!.seen).toBeGreaterThan(0);
  });

  it("copies a moved or renamed event onto the item, without pushing it back", async () => {
    await connect();
    const item = await task("Essay");
    await pullCalendarChanges(ctx); // first full listing
    fake.remoteEdit(await eventOf(item.id), {
      summary: "Due: Essay (final)",
      start: { dateTime: "2026-11-29T12:30:00.000Z", timeZone: "Asia/Kolkata" },
      end: { dateTime: "2026-11-29T13:00:00.000Z", timeZone: "Asia/Kolkata" },
    });
    const callsBefore = fake.calls.length;
    expect(await pullCalendarChanges(ctx)).toMatchObject({ applied: 1 });
    const r = await row(item.id);
    expect(r.title).toBe("Essay (final)");
    expect(r.dueAt?.toISOString()).toBe("2026-11-29T12:30:00.000Z");
    expect(r.gcalSyncStatus).toBe("synced");
    expect(fake.calls.length).toBe(callsBefore);
    // Settled: nothing more to push or pull.
    expect((await syncDirty(ctx))?.updated).toBe(0);
    expect(await pullCalendarChanges(ctx)).toMatchObject({ applied: 0 });
  });

  it("reads all-day changes and multi-day events", async () => {
    await connect();
    const fest = await createItem(
      { type: "event", title: "Fest", startAt: ist("2026-12-04T18:00:00"), endAt: ist("2026-12-04T20:00:00") },
      ctx,
    );
    await pullCalendarChanges(ctx);
    fake.remoteEdit(await eventOf(fest.id), { start: { date: "2026-12-05" }, end: { date: "2026-12-08" } });
    await pullCalendarChanges(ctx);
    const r = await row(fest.id);
    expect(r.allDay).toBe(true);
    expect(r.startAt?.toISOString()).toBe(ist("2026-12-05T00:00:00").toISOString());
    expect(r.endAt?.toISOString()).toBe(ist("2026-12-07T00:00:00").toISOString());
  });

  it("marks an item dropped when its event is deleted, but keeps finished items finished", async () => {
    await connect();
    const open = await task("Viva");
    const done = await task("Quiz");
    await setStatus({ id: done.id, status: "done" }, ctx);
    await pullCalendarChanges(ctx);
    fake.remoteDelete(await eventOf(open.id));
    fake.remoteDelete(await eventOf(done.id));
    expect(await pullCalendarChanges(ctx)).toMatchObject({ dropped: 1 });
    expect((await row(open.id)).status).toBe("dropped");
    const d = await row(done.id);
    expect(d.status).toBe("done");
    expect(d.gcalEventId).toBeNull();
    // A dropped item doesn't come back on the next push.
    expect((await syncDirty(ctx))?.created).toBe(0);
  });

  it("last write wins when both sides changed", async () => {
    await connect();
    const item = await task("Report");
    await pullCalendarChanges(ctx);
    const eventId = await eventOf(item.id);

    // Orbit edit that couldn't be pushed, then an *older* calendar edit arrives: Orbit wins.
    fake.failNext = new GoogleApiError(500, "Backend Error");
    await updateItem({ id: item.id, title: "Report (Orbit)" }, ctx);
    fake.remoteEdit(eventId, { summary: "Due: Report (Google)" }, new Date(Date.now() - 3_600_000));
    expect(await pullCalendarChanges(ctx)).toMatchObject({ keptOrbit: 1, applied: 0 });
    expect((await row(item.id)).title).toBe("Report (Orbit)");
    expect(fake.events.get(eventId)?.summary).toBe("Due: Report (Orbit)");

    // A *newer* calendar edit wins over an unpushed Orbit edit.
    fake.failNext = new GoogleApiError(500, "Backend Error");
    await updateItem({ id: item.id, title: "Report v3 (Orbit)" }, ctx);
    fake.remoteEdit(eventId, { summary: "Due: Report v3 (Google)" }, new Date(Date.now() + 3_600_000));
    expect(await pullCalendarChanges(ctx)).toMatchObject({ applied: 1 });
    expect((await row(item.id)).title).toBe("Report v3 (Google)");
  });

  it("starts over when Google expires the sync token", async () => {
    await connect();
    const item = await task("Lab");
    await pullCalendarChanges(ctx);
    fake.remoteEdit(await eventOf(item.id), { summary: "Due: Lab 2" });
    fake.expireTokens = true;
    expect(await pullCalendarChanges(ctx)).toMatchObject({ applied: 1 });
    expect((await row(item.id)).title).toBe("Lab 2");
  });

  it("does nothing while switched off", async () => {
    await connect();
    await updateSettings({ gcalImportEnabled: false });
    expect(await pullCalendarChanges(ctx)).toBeNull();
  });
});

describe("other Google events in the Calendar view", () => {
  const range = { from: "2026-11-16", to: "2026-11-22" };

  it("lists events from ticked calendars, not Orbit's own or hidden ones", async () => {
    await connect();
    fake.others.set("primary@example.com", [
      { id: "a", summary: "Dentist", start: { dateTime: "2026-11-20T05:00:00Z" }, end: { dateTime: "2026-11-20T06:00:00Z" } },
      { id: "b", summary: "Cancelled", status: "cancelled", start: { dateTime: "2026-11-20T05:00:00Z" } },
      { id: "c", summary: "Due: Essay", start: { dateTime: "2026-11-20T05:00:00Z" }, extendedProperties: { private: { orbitItemId: "x" } } },
    ]);
    fake.others.set("holidays", [{ id: "h", summary: "Guru Nanak Jayanti", start: { date: "2026-11-21" }, end: { date: "2026-11-22" } }]);
    fake.others.set("hidden", [{ id: "z", summary: "Secret", start: { date: "2026-11-20" } }]);

    const events = await listGoogleEventsInRange(range);
    expect(events.map((e) => e.title)).toEqual(["Dentist", "Guru Nanak Jayanti"]);
    expect(events[0]).toMatchObject({ calendar: "Me", allDay: false });
    expect(fake.calls).not.toContain("list:cal-Orbit");
    expect(fake.calls).not.toContain("list:hidden");
  });

  it("shows nothing when switched off or not connected", async () => {
    expect(await listGoogleEventsInRange(range)).toEqual([]);
    await connect();
    await updateSettings({ showGcalEvents: false });
    expect(await listGoogleEventsInRange({ from: "2026-12-01", to: "2026-12-07" })).toEqual([]);
  });
});
describe("suggestions from the user's own Google calendars", () => {
  const timed = (id: string, summary: string, start: string, end: string, extra: Partial<RawEvent> = {}): RawEvent => ({
    id,
    status: "confirmed",
    summary,
    htmlLink: `https://calendar.google.com/event?eid=${id}`,
    start: { dateTime: `${start}+05:30` },
    end: { dateTime: `${end}+05:30` },
    ...extra,
  });
  const COMP = timed("comp1", "Gemini for Bharat: Challenge Day", "2026-11-28T10:00:00", "2026-11-28T18:00:00");

  beforeEach(() => {
    fake.others.set("primary@example.com", [
      COMP,
      timed("class1", "DBMS lecture", "2026-11-20T09:00:00", "2026-11-20T10:00:00", { recurringEventId: "class" }), // timetable
      timed("gone1", "Cancelled meetup", "2026-11-21T09:00:00", "2026-11-21T10:00:00", { status: "cancelled" }),
      timed("past1", "Earlier today", "2026-11-19T07:00:00", "2026-11-19T08:00:00"), // over by 10:00
      { id: "fest", status: "confirmed", summary: "Oasis", start: { date: "2026-11-19" }, end: { date: "2026-11-22" } }, // all-day, still on
    ]);
    fake.others.set("holidays", [{ id: "h1", summary: "Guru Nanak Jayanti", start: { date: "2026-11-24" }, end: { date: "2026-11-25" } }]);
  });

  it("offers single, upcoming events from the user's own calendars, without duplicates", async () => {
    expect(await refreshCalendarSuggestions(ctx)).toBeNull(); // not connected
    await connect();
    expect(await refreshCalendarSuggestions(ctx)).toEqual({ seen: 2, pending: 2, itemsUpdated: 0 });
    expect(await refreshCalendarSuggestions(ctx)).toEqual({ seen: 2, pending: 2, itemsUpdated: 0 });
    const list = await listCalendarSuggestions();
    expect(list.map((s) => s.title)).toEqual(["Oasis", "Gemini for Bharat: Challenge Day"]);
    expect(list[1]).toMatchObject({ calendarName: "Me", allDay: false, link: COMP.htmlLink });
    // Orbit's own calendar and read-only ones (holidays) are never read.
    expect(fake.calls.filter((c) => c.startsWith("list:"))).not.toContain("list:holidays");
  });

  it("follows edits and deletions in Google while waiting", async () => {
    await connect();
    await refreshCalendarSuggestions(ctx);
    fake.others.set("primary@example.com", [{ ...COMP, summary: "Challenge Day (moved)", start: { dateTime: "2026-11-29T10:00:00+05:30" } }]);
    await refreshCalendarSuggestions(ctx);
    const list = await listCalendarSuggestions();
    expect(list).toHaveLength(1); // Oasis is gone from Google
    expect(list[0]).toMatchObject({ title: "Challenge Day (moved)", startAt: ist("2026-11-29T10:00:00") });
  });

  it("adding makes an Orbit item without a second copy in Google, and hides its greyed twin", async () => {
    await connect();
    await refreshCalendarSuggestions(ctx);
    const comp = (await listCalendarSuggestions()).find((s) => s.eventId === "comp1")!;
    fake.calls = [];
    const item = await addCalendarSuggestion({ id: comp.id }, ctx);
    expect(item).toMatchObject({
      type: "event",
      title: "Gemini for Bharat: Challenge Day",
      source: "gcal",
      startAt: ist("2026-11-28T10:00:00"),
      endAt: ist("2026-11-28T18:00:00"),
      gcalSyncStatus: "none",
    });
    expect(item.links).toEqual([{ url: COMP.htmlLink, label: "Google Calendar" }]);
    expect(fake.calls).not.toContain("insert");
    expect(await countCalendarSuggestions()).toBe(1);
    await expect(addCalendarSuggestion({ id: comp.id }, ctx)).rejects.toThrow(/already added/);
    // Still in Google, but the Calendar view shows the Orbit item instead of a greyed copy.
    const greyed = await listGoogleEventsInRange({ from: "2026-11-27", to: "2026-11-29" });
    expect(greyed.map((e) => e.eventId)).not.toContain("comp1");
    // Refreshing doesn't offer it again.
    await refreshCalendarSuggestions(ctx);
    expect((await listCalendarSuggestions()).map((s) => s.eventId)).toEqual(["fest"]);
  });

  it("edit then add, as a deadline in an area", async () => {
    await connect();
    await refreshCalendarSuggestions(ctx);
    const comp = (await listCalendarSuggestions()).find((s) => s.eventId === "comp1")!;
    const item = await addCalendarSuggestion(
      { id: comp.id, edits: { title: "Challenge submission", type: "task", date: "2026-11-28", time: "18:00", areaId: null, priority: 1 } },
      ctx,
    );
    expect(item).toMatchObject({ type: "task", title: "Challenge submission", dueAt: ist("2026-11-28T18:00:00"), priority: 1, gcalSyncStatus: "synced" });
    // Edits made while adding go to the Google event too (a task is a short block at its deadline).
    expect(fake.lastPatch).toEqual({
      summary: "Challenge submission",
      start: { date: null, dateTime: ist("2026-11-28T18:00:00").toISOString(), timeZone: "Asia/Kolkata" },
      end: { date: null, dateTime: ist("2026-11-28T18:30:00").toISOString(), timeZone: "Asia/Kolkata" },
    });
    expect(fake.calls).not.toContain("insert");
  });

  const own = () => fake.others.get("primary@example.com")!.find((e) => e.id === "comp1")!;
  const addComp = async () => {
    await connect();
    await refreshCalendarSuggestions(ctx);
    const comp = (await listCalendarSuggestions()).find((s) => s.eventId === "comp1")!;
    return addCalendarSuggestion({ id: comp.id }, ctx);
  };

  it("brings the event's description in as notes; adding as-is changes nothing in Google", async () => {
    fake.others.set("primary@example.com", [{ ...COMP, description: "Round 1 on <b>Unstop</b><br>Team of 3" }]);
    const item = await addComp();
    expect(item.notes).toBe("Round 1 on Unstop\nTeam of 3");
    expect(fake.calls.filter((c) => c.startsWith("patch:"))).toEqual([]);
    await syncDirty({ now });
    expect(fake.calls.filter((c) => c.startsWith("patch:"))).toEqual([]);
  });

  it("Orbit edits to title, time and notes go to the Google event; done and delete don't", async () => {
    const item = await addComp();
    fake.calls = [];
    await updateItem({ id: item.id, title: "Challenge Day (finals)", startAt: ist("2026-11-29T11:00:00"), endAt: ist("2026-11-29T17:00:00") }, ctx);
    expect(own()).toMatchObject({
      summary: "Challenge Day (finals)",
      start: { dateTime: ist("2026-11-29T11:00:00").toISOString(), timeZone: "Asia/Kolkata" },
      end: { dateTime: ist("2026-11-29T17:00:00").toISOString(), timeZone: "Asia/Kolkata" },
    });
    expect(own().description).toBeUndefined(); // an empty note never touches the description
    await updateItem({ id: item.id, notes: "Carry ID" }, ctx);
    expect(fake.lastPatch).toEqual({ description: "Carry ID" });
    expect((await row(item.id)).gcalSyncStatus).toBe("synced");

    fake.calls = [];
    await setStatus({ id: item.id, status: "done" }, ctx);
    await deleteItem(item.id, ctx);
    await syncDirty({ now });
    expect(fake.calls.filter((c) => c.startsWith("patch:") || c === "delete" || c === "insert")).toEqual([]);
    expect(own().summary).toBe("Challenge Day (finals)");
  });

  it("Google edits reach the item in the daily refresh, once, and aren't pushed back", async () => {
    const item = await addComp();
    const later = new Date(Date.now() + 60_000).toISOString();
    fake.others.set("primary@example.com", [
      { ...own(), summary: "Challenge Day (venue change)", start: { dateTime: "2026-11-28T12:00:00+05:30" }, end: { dateTime: "2026-11-28T20:00:00+05:30" }, description: "Hall B", etag: '"g2"', updated: later },
    ]);
    fake.calls = [];
    expect(await refreshCalendarSuggestions(ctx)).toMatchObject({ itemsUpdated: 1 });
    expect(await row(item.id)).toMatchObject({
      title: "Challenge Day (venue change)",
      startAt: ist("2026-11-28T12:00:00"),
      endAt: ist("2026-11-28T20:00:00"),
      notes: "Hall B",
      gcalEtag: '"g2"',
    });
    await syncDirty({ now });
    expect(await refreshCalendarSuggestions(ctx)).toMatchObject({ itemsUpdated: 0 });
    expect(fake.calls.filter((c) => c.startsWith("patch:"))).toEqual([]);
  });

  it("an event deleted in Google stays deleted; the item keeps working", async () => {
    const item = await addComp();
    fake.others.set("primary@example.com", []);
    fake.calls = [];
    await updateItem({ id: item.id, title: "Challenge (offline now)" }, ctx);
    expect(fake.calls).toEqual(["get:comp1"]);
    expect(await row(item.id)).toMatchObject({ title: "Challenge (offline now)", gcalSyncStatus: "none" });
  });

  it("dismissed events stay dismissed; undo brings them back", async () => {
    await connect();
    await refreshCalendarSuggestions(ctx);
    const fest = (await listCalendarSuggestions()).find((s) => s.eventId === "fest")!;
    await dismissCalendarSuggestion(fest.id, ctx);
    await refreshCalendarSuggestions(ctx);
    expect((await listCalendarSuggestions()).map((s) => s.eventId)).toEqual(["comp1"]);
    await restoreCalendarSuggestion(fest.id);
    expect(await countCalendarSuggestions()).toBe(2);
  });
});
