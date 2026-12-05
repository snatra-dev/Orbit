import "server-only";
import { and, asc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { descriptionToText, itemPatchFromEvent, suggestionFromEvent, type CalendarSuggestionInput } from "@/lib/gcal/incoming";
import { localDateOf } from "@/lib/time";
import { candidateEditSchema, type CandidateEditInput } from "@/lib/validation/candidates";
import { db, schema } from "../db";
import { NotFoundError, ValidationError } from "../errors";
import { GoogleAuthRevokedError, type RawEvent } from "../integrations/google";
import { parseEventKey, syncItems } from "./calendar-sync";
import type { ServiceContext } from "./context";
import { calendarClient, getConnection } from "./google";
import { createItem, getItem, type ItemView } from "./items";

/**
 * Events the user put in their own Google calendars, offered in the Inbox like Gmail finds
 * (user, 2026-12-06: "it asks me first, like the emails"). The daily refresh (and Scan now)
 * updates the list; an event becomes an item only when the user adds it. Added items have
 * source `gcal`: they're never copied to Orbit's calendar (isSyncable), but edits sync both
 * ways with the original event (calendar-sync syncOwnEvent; pullOwnEvents below). Deletes
 * and "done" don't sync.
 */

const { calendarSuggestions } = schema;
export type CalendarSuggestionRow = typeof calendarSuggestions.$inferSelect;

/** Calendars read per refresh (the user's own and ones they can edit). */
const MAX_CALENDARS = 10;

/**
 * Re-reads every upcoming event in the user's calendars (except Orbit's own; no end date,
 * user 2026-12-06) and brings the pending suggestions up to date: new events are added, moved
 * or renamed ones updated, and ones deleted in Google (or now over) removed. Added and
 * dismissed events stay as they are, but Google edits to added ones are copied onto their
 * items. Returns null when Calendar isn't connected.
 */
export async function refreshCalendarSuggestions(
  ctx: { now: Date },
): Promise<{ seen: number; pending: number; itemsUpdated: number } | null> {
  const conn = await getConnection("calendar");
  if (!conn || conn.status !== "ok" || !conn.calendarId) return null;
  const client = calendarClient();
  const calendars = (await client.listCalendars("writer")).filter((c) => c.id !== conn.calendarId).slice(0, MAX_CALENDARS);
  const found: CalendarSuggestionInput[] = [];
  const events = new Map<string, RawEvent>();
  let complete = true;
  for (const c of calendars) {
    try {
      for (const e of await client.listEvents(c.id, { timeMin: ctx.now })) {
        const s = suggestionFromEvent(e, { id: c.id, name: c.summary }, ctx.now);
        if (!s) continue;
        found.push(s);
        events.set(s.eventKey, e);
      }
    } catch (error) {
      if (error instanceof GoogleAuthRevokedError) throw error;
      // One unreadable calendar shouldn't hide the others.
      console.error(`Couldn't read Google calendar ${c.summary}:`, error);
      complete = false;
    }
  }

  for (const s of found) {
    await db()
      .insert(calendarSuggestions)
      .values(s)
      .onConflictDoUpdate({
        target: calendarSuggestions.eventKey,
        set: { title: s.title, calendarName: s.calendarName, startAt: s.startAt, endAt: s.endAt, allDay: s.allDay, link: s.link, updatedAt: ctx.now },
        setWhere: eq(calendarSuggestions.status, "pending"),
      });
  }
  // Pending ones Google no longer has in the window: deleted, moved away or over. Skipped
  // when a calendar couldn't be read, so its suggestions aren't lost.
  const keys = found.map((s) => s.eventKey);
  if (complete) await db()
    .delete(calendarSuggestions)
    .where(and(eq(calendarSuggestions.status, "pending"), keys.length ? notInArray(calendarSuggestions.eventKey, keys) : undefined));
  const itemsUpdated = await pullOwnEvents(events, ctx);
  return { seen: found.length, pending: await countCalendarSuggestions(), itemsUpdated };
}

/**
 * Google → Orbit for added events: an event changed in Google since Orbit last saw it
 * (different etag, updated later) copies its title, date/time and description onto the item,
 * unless the item was edited in Orbit more recently and not yet pushed (then Orbit's version
 * is pushed). Writes stamp updated_at = gcal_synced_at so they aren't pushed back.
 */
async function pullOwnEvents(events: Map<string, RawEvent>, ctx: { now: Date }): Promise<number> {
  if (events.size === 0) return 0;
  const rows = await db()
    .select()
    .from(schema.items)
    .where(and(eq(schema.items.source, "gcal"), inArray(schema.items.sourceRef, [...events.keys()]), isNull(schema.items.deletedAt)));
  let updated = 0;
  const repush: string[] = [];
  for (const row of rows) {
    const e = events.get(row.sourceRef!)!;
    const remoteAt = e.updated ? new Date(e.updated) : ctx.now;
    const changedInGoogle = e.etag !== row.gcalEtag && (!row.gcalSyncedAt || remoteAt > row.gcalSyncedAt);
    if (!changedInGoogle) continue;
    const changedInOrbit = !row.gcalSyncedAt || row.updatedAt > row.gcalSyncedAt;
    if (changedInOrbit && row.updatedAt > remoteAt) {
      repush.push(row.id);
      continue;
    }
    const patch = itemPatchFromEvent(e, row.type);
    if (!patch) continue;
    const next = {
      title: patch.title ?? row.title,
      dueAt: patch.dueAt !== undefined ? patch.dueAt : row.dueAt,
      startAt: patch.startAt !== undefined ? patch.startAt : row.startAt,
      endAt: patch.endAt !== undefined ? patch.endAt : row.endAt,
      allDay: patch.allDay,
      notes: descriptionToText(e.description) || row.notes,
    };
    const moved = (row.dueAt ?? row.startAt)?.getTime() !== (next.dueAt ?? next.startAt)?.getTime();
    const stamp = new Date();
    await db()
      .update(schema.items)
      .set({
        ...next,
        // A new date restarts the reminder spacing, as for edits made in Orbit.
        ...(moved ? { reminderAnchorOn: localDateOf(ctx.now), snoozedUntil: null } : {}),
        gcalEtag: e.etag ?? null,
        gcalSyncStatus: "synced",
        gcalError: null,
        updatedAt: stamp,
        gcalSyncedAt: stamp,
      })
      .where(eq(schema.items.id, row.id));
    updated++;
  }
  if (repush.length) await syncItems(repush);
  return updated;
}

export async function listCalendarSuggestions(): Promise<CalendarSuggestionRow[]> {
  return db().select().from(calendarSuggestions).where(eq(calendarSuggestions.status, "pending")).orderBy(asc(calendarSuggestions.startAt));
}

export async function countCalendarSuggestions(): Promise<number> {
  const [row] = await db()
    .select({ n: sql<number>`count(*)::int` })
    .from(calendarSuggestions)
    .where(eq(calendarSuggestions.status, "pending"));
  return row?.n ?? 0;
}

/** Google event ids already added to Orbit (the Calendar view hides their greyed copy). */
export async function addedEventIds(): Promise<Set<string>> {
  const rows = await db().select({ id: calendarSuggestions.eventId }).from(calendarSuggestions).where(eq(calendarSuggestions.status, "added"));
  return new Set(rows.map((r) => r.id));
}

async function getPending(id: string): Promise<CalendarSuggestionRow> {
  const [row] = await db().select().from(calendarSuggestions).where(eq(calendarSuggestions.id, id));
  if (!row) throw new NotFoundError("That calendar event isn't in the Inbox any more");
  if (row.status !== "pending") throw new ValidationError(`That calendar event was already ${row.status}`);
  return row;
}

/**
 * Adds the event to Orbit, as it is in Google or with the user's edits. The item appears in
 * Orbit's views and reminders; Google Calendar keeps the original (no second copy).
 */
export async function addCalendarSuggestion(input: { id: string; edits?: CandidateEditInput }, ctx: ServiceContext): Promise<ItemView> {
  const s = await getPending(input.id);
  let fields = {
    title: s.title,
    type: "event" as "task" | "event",
    dueAt: null as Date | null,
    startAt: s.startAt as Date | null,
    endAt: s.endAt,
    allDay: s.allDay,
    areaId: null as string | null,
    priority: 2,
  };
  if (input.edits) {
    const parsed = candidateEditSchema.safeParse(input.edits);
    if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? "Check the details");
    fields = parsed.data;
  }
  // The event's description becomes the item's notes (best effort: the add works without it).
  const ref = parseEventKey(s.eventKey);
  const event = ref ? await calendarClient().getEvent(ref.calendarId, ref.eventId).catch(() => null) : null;
  const item = await createItem(
    {
      ...fields,
      notes: descriptionToText(event?.description) || null,
      links: s.link ? [{ url: s.link, label: "Google Calendar" }] : [],
    },
    { now: ctx.now, source: "gcal" },
  );
  // Linked to the event. Added as it is: in step with Google. Edited first: the edits go to
  // the Google event too (left "changed since last sync", then pushed).
  await db()
    .update(schema.items)
    .set({
      sourceRef: s.eventKey,
      gcalEtag: event?.etag ?? null,
      gcalSyncedAt: input.edits ? null : item.updatedAt,
      updatedAt: item.updatedAt,
    })
    .where(eq(schema.items.id, item.id));
  await db().update(calendarSuggestions).set({ status: "added", itemId: item.id, resolvedAt: ctx.now }).where(eq(calendarSuggestions.id, s.id));
  if (input.edits) await syncItems([item.id]);
  return getItem(item.id, ctx);
}

export async function dismissCalendarSuggestion(id: string, ctx: Pick<ServiceContext, "now">) {
  const s = await getPending(id);
  await db().update(calendarSuggestions).set({ status: "dismissed", resolvedAt: ctx.now }).where(eq(calendarSuggestions.id, s.id));
  return { id: s.id, title: s.title };
}

/** Undo for a dismiss. */
export async function restoreCalendarSuggestion(id: string) {
  const [row] = await db()
    .update(calendarSuggestions)
    .set({ status: "pending", resolvedAt: null })
    .where(and(eq(calendarSuggestions.id, id), eq(calendarSuggestions.status, "dismissed")))
    .returning({ id: calendarSuggestions.id });
  if (!row) throw new NotFoundError("Nothing to restore");
}

/** "Dismiss all" for a first run that offers more than the user wants. */
export async function dismissAllCalendarSuggestions(ids: readonly string[], ctx: Pick<ServiceContext, "now">): Promise<number> {
  if (ids.length === 0) return 0;
  const rows = await db()
    .update(calendarSuggestions)
    .set({ status: "dismissed", resolvedAt: ctx.now })
    .where(and(inArray(calendarSuggestions.id, [...ids]), eq(calendarSuggestions.status, "pending")))
    .returning({ id: calendarSuggestions.id });
  return rows.length;
}
