import "server-only";
import { and, eq, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { APP_NAME } from "@/lib/config";
import { env } from "@/lib/env";
import { itemToEvent, ownEventPatch } from "@/lib/gcal/event";
import { itemPatchFromEvent, toExternalEvent, type ExternalEvent } from "@/lib/gcal/incoming";
import { addLocalDays, localDateOf, startOfLocalDate, type LocalDate } from "@/lib/time";
import { db, schema } from "../db";
import { GoogleApiError, GoogleAuthRevokedError, type CalendarClient, type RawEvent } from "../integrations/google";
import { calendarClient, forgetCalendarEvents, getConnection, updateConnection, type Connection } from "./google";
import { addedEventIds } from "./calendar-suggestions";
import { getSettings } from "./settings";

/**
 * Push sync: item → Google Calendar event (CLAUDE.md → "Calendar sync failures must not fail
 * the item write"). Every item write calls syncItems() with the ids it touched; the sync reads
 * the row as it is now and creates, updates or deletes the event to match, so calling it
 * twice is harmless.
 *
 * Bookkeeping on the item: gcal_synced_at = the item's updated_at that was last pushed, so
 * `updated_at > gcal_synced_at` means "changed since". Failures leave gcal_sync_status =
 * error (or pending when Google access is broken) and syncDirty() retries them (daily tick
 * from Phase 5, Settings → "Sync now", and after reconnecting).
 */

const { items } = schema;
type ItemRow = typeof items.$inferSelect;
export type SyncOutcome = "skipped" | "created" | "updated" | "deleted" | "unchanged" | "error";

const CONCURRENCY = 4;
/** Finished items older than this aren't back-filled when connecting. */
const BACKFILL_DAYS = 30;

/** The live calendar connection with a target calendar, or null (sync off). */
async function activeCalendar(): Promise<(Connection & { calendarId: string }) | null> {
  const conn = await getConnection("calendar");
  if (!conn || conn.status !== "ok" || !conn.calendarId) return null;
  return conn as Connection & { calendarId: string };
}

/** Writes sync bookkeeping without bumping updated_at (and only if nobody edited meanwhile). */
async function record(row: ItemRow, patch: Partial<ItemRow>) {
  await db()
    .update(items)
    .set({ ...patch, updatedAt: row.updatedAt })
    .where(
      and(
        eq(items.id, row.id),
        // JS dates have millisecond precision, Postgres microseconds.
        sql`date_trunc('milliseconds', ${items.updatedAt}) = ${row.updatedAt.toISOString()}::timestamptz`,
      ),
    );
}

/** `<calendarId>|<eventId>` of an item added from the user's own Google calendar. */
export function parseEventKey(key: string): { calendarId: string; eventId: string } | null {
  const at = key.lastIndexOf("|");
  return at > 0 ? { calendarId: key.slice(0, at), eventId: key.slice(at + 1) } : null;
}

/**
 * An item added from the user's own Google calendar (source `gcal`): Orbit edits to its title,
 * date/time and notes are copied onto that event (user, 2026-12-06). Marking it done or
 * dropped, or deleting it, leaves the event alone; an event deleted in Google stays deleted.
 * The event isn't Orbit's, so it's patched field by field and never re-created or removed.
 */
async function syncOwnEvent(row: ItemRow, client: CalendarClient): Promise<SyncOutcome> {
  const ref = row.sourceRef ? parseEventKey(row.sourceRef) : null;
  if (!ref) return "unchanged"; // still being added (createItem syncs before source_ref is set)
  const dirty = !row.gcalSyncedAt || row.updatedAt > row.gcalSyncedAt || row.gcalSyncStatus === "error" || row.gcalSyncStatus === "pending";
  if (!dirty) return "unchanged";
  if (row.deletedAt || row.status === "dropped") {
    await record(row, { gcalSyncStatus: "none", gcalSyncedAt: row.updatedAt, gcalError: null });
    return "unchanged";
  }
  let current;
  try {
    current = await client.getEvent(ref.calendarId, ref.eventId);
  } catch (error) {
    if (!(error instanceof GoogleApiError && (error.status === 404 || error.status === 410))) throw error;
    current = null;
  }
  if (!current || current.status === "cancelled") {
    // Deleted in Google: deletes don't sync, so the item just stops following it.
    await record(row, { gcalSyncStatus: "none", gcalSyncedAt: row.updatedAt, gcalError: null });
    return "unchanged";
  }
  const patch = ownEventPatch(row, current);
  const etag = patch ? (await client.patchEvent(ref.calendarId, ref.eventId, patch)).etag : current.etag;
  await record(row, { gcalEtag: etag ?? null, gcalSyncStatus: "synced", gcalSyncedAt: row.updatedAt, gcalError: null });
  return patch ? "updated" : "unchanged";
}

async function syncRow(
  row: ItemRow,
  ctx: { client: CalendarClient; calendarId: string; popups: boolean },
): Promise<SyncOutcome> {
  if (row.source === "gcal") {
    try {
      return await syncOwnEvent(row, ctx.client);
    } catch (error) {
      const revoked = error instanceof GoogleAuthRevokedError;
      const message = error instanceof Error ? error.message : String(error);
      await record(row, { gcalSyncStatus: revoked ? "pending" : "error", gcalError: message.slice(0, 500) });
      if (revoked) throw error;
      console.error(`Couldn't update the Google event for item ${row.id}:`, message);
      return "error";
    }
  }
  const body = itemToEvent(row, { popups: ctx.popups, appUrl: env().BETTER_AUTH_URL });
  const { client, calendarId } = ctx;
  try {
    if (!body) {
      if (!row.gcalEventId) {
        if (row.gcalSyncStatus !== "none") await record(row, { gcalSyncStatus: "none", gcalSyncedAt: row.updatedAt });
        return "unchanged";
      }
      await client.deleteEvent(calendarId, row.gcalEventId);
      await record(row, {
        gcalEventId: null,
        gcalEtag: null,
        gcalSyncStatus: "none",
        gcalSyncedAt: row.updatedAt,
        gcalError: null,
      });
      return "deleted";
    }

    let ref;
    let outcome: SyncOutcome = "updated";
    if (row.gcalEventId) {
      try {
        ref = await client.updateEvent(calendarId, row.gcalEventId, body);
      } catch (error) {
        // Deleted on the calendar side: put it back (the item is the source of truth).
        if (!(error instanceof GoogleApiError && (error.status === 404 || error.status === 410))) throw error;
      }
    }
    if (!ref) {
      ref = await client.insertEvent(calendarId, body);
      outcome = "created";
    }
    await record(row, {
      gcalEventId: ref.id,
      gcalEtag: ref.etag,
      gcalSyncStatus: "synced",
      gcalSyncedAt: row.updatedAt,
      gcalError: null,
    });
    return outcome;
  } catch (error) {
    const revoked = error instanceof GoogleAuthRevokedError;
    const message = error instanceof Error ? error.message : String(error);
    // Broken access → pending (catches up after reconnecting); anything else → error (retried).
    await record(row, { gcalSyncStatus: revoked ? "pending" : "error", gcalError: message.slice(0, 500) });
    if (revoked) throw error;
    console.error(`Calendar sync failed for item ${row.id}:`, message);
    return "error";
  }
}

/**
 * Brings these items' calendar events up to date. Never throws: the item write that called
 * it has already succeeded.
 */
export async function syncItems(ids: readonly string[]): Promise<Record<SyncOutcome, number>> {
  const tally: Record<SyncOutcome, number> = { skipped: 0, created: 0, updated: 0, deleted: 0, unchanged: 0, error: 0 };
  if (ids.length === 0) return tally;
  try {
    const conn = await activeCalendar();
    if (!conn) {
      tally.skipped = ids.length;
      return tally;
    }
    const rows = await db().select().from(items).where(inArray(items.id, [...new Set(ids)]));
    const ctx = { client: calendarClient(), calendarId: conn.calendarId, popups: (await getSettings()).gcalPopups };

    let index = 0;
    let revoked = false;
    const worker = async () => {
      while (index < rows.length && !revoked) {
        const row = rows[index++]!;
        try {
          tally[await syncRow(row, ctx)]++;
        } catch {
          revoked = true; // stop: every further call would fail the same way
          tally.error++;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, rows.length) }, worker));
    if (tally.error === 0) await updateConnection("calendar", { lastSyncAt: new Date(), lastError: null });
    else await updateConnection("calendar", { lastError: `${tally.error} item(s) failed to sync; they'll be retried.` });
  } catch (error) {
    console.error("Calendar sync failed:", error);
  }
  return tally;
}

/**
 * Everything that needs pushing: changed since last sync, failed, or never synced (open
 * items, plus recently finished ones). Used after connecting, by "Sync now" and the tick.
 */
export async function syncDirty(ctx: { now: Date }, limit = 500) {
  if (!(await activeCalendar())) return null;
  const since = new Date(ctx.now.getTime() - BACKFILL_DAYS * 86_400_000);
  const anchor = sql`coalesce(${items.dueAt}, ${items.startAt})`;
  const rows = await db()
    .select({ id: items.id })
    .from(items)
    .where(
      or(
        inArray(items.gcalSyncStatus, ["pending", "error"]),
        and(isNotNull(items.gcalEventId), or(isNull(items.gcalSyncedAt), gt(items.updatedAt, items.gcalSyncedAt))),
        and(
          isNull(items.gcalEventId),
          isNull(items.deletedAt),
          isNull(items.rrule),
          sql`${anchor} is not null`,
          or(isNull(items.gcalSyncedAt), gt(items.updatedAt, items.gcalSyncedAt)),
          or(inArray(items.status, ["todo", "in_progress"]), sql`${anchor} >= ${since.toISOString()}::timestamptz`),
        ),
      ),
    )
    .limit(limit);
  return syncItems(rows.map((r) => r.id));
}

// ---------------------------------------------------------------------------
// Pull: edits made in Google Calendar (opt-in: settings.gcal_import_enabled)
// ---------------------------------------------------------------------------

export type PullResult = { applied: number; dropped: number; keptOrbit: number; seen: number };

/**
 * Reads what changed on Orbit's calendar since the last pull (incremental sync token) and
 * applies it, last write wins:
 * - our own pushes come back with the etag we stored → ignored;
 * - an edited time or title → copied onto the item, unless the item changed in Orbit
 *   after the calendar edit (then Orbit's version is pushed again);
 * - a deleted event → the item is marked dropped (still listed under Done, reversible),
 *   unless it changed in Orbit since the last push (then the event is re-created).
 * Events Orbit didn't make are left alone.
 */
export async function pullCalendarChanges(ctx: { now: Date }): Promise<PullResult | null> {
  const conn = await activeCalendar();
  if (!conn) return null;
  if (!(await getSettings()).gcalImportEnabled) return null;
  const client = calendarClient();
  const result: PullResult = { applied: 0, dropped: 0, keptOrbit: 0, seen: 0 };

  let syncToken = conn.calendarSyncToken;
  let pageToken: string | undefined;
  let nextSyncToken: string | undefined;
  let restarted = false;
  const repush: string[] = [];

  for (;;) {
    let page;
    try {
      page = await client.listChanges(conn.calendarId, { syncToken, pageToken });
    } catch (error) {
      // Expired token: start again with a full listing (once).
      if (error instanceof GoogleApiError && error.status === 410 && !restarted) {
        restarted = true;
        syncToken = null;
        pageToken = undefined;
        continue;
      }
      throw error;
    }
    for (const event of page.items) {
      result.seen++;
      const outcome = await applyRemoteEvent(event, ctx);
      if (outcome === "applied") result.applied++;
      if (outcome === "dropped") result.dropped++;
      if (outcome.startsWith("repush:")) {
        result.keptOrbit++;
        repush.push(outcome.slice(7));
      }
    }
    pageToken = page.nextPageToken;
    if (!pageToken) {
      nextSyncToken = page.nextSyncToken;
      break;
    }
  }

  await updateConnection("calendar", {
    calendarSyncToken: nextSyncToken ?? syncToken ?? null,
    lastSyncAt: new Date(),
  });
  if (repush.length) await syncItems(repush);
  return result;
}

async function applyRemoteEvent(
  event: RawEvent,
  ctx: { now: Date },
): Promise<"ignored" | "applied" | "dropped" | `repush:${string}`> {
  const [row] = await db().select().from(items).where(eq(items.gcalEventId, event.id)).limit(1);
  if (!row || row.deletedAt) return "ignored";
  if (event.etag && event.etag === row.gcalEtag) return "ignored"; // our own write echoing back
  if (event.recurrence?.length) return "ignored"; // made repeating in Google: not supported, keep Orbit's

  const changedInOrbit = !row.gcalSyncedAt || row.updatedAt > row.gcalSyncedAt;
  const remoteAt = event.updated ? new Date(event.updated) : ctx.now;
  const orbitWins = changedInOrbit && row.updatedAt > remoteAt;

  if (event.status === "cancelled") {
    if (changedInOrbit) {
      // Forget the dead event; the push creates a fresh one.
      await record(row, { gcalEventId: null, gcalEtag: null, gcalSyncStatus: "pending" });
      return `repush:${row.id}`;
    }
    if (row.status === "done") {
      // Tidying finished deadlines out of the calendar shouldn't un-finish them.
      await record(row, { gcalEventId: null, gcalEtag: null, gcalSyncStatus: "none", gcalError: null });
      return "ignored";
    }
    const stamp = new Date();
    await db()
      .update(items)
      .set({
        status: "dropped",
        completedAt: null,
        gcalEventId: null,
        gcalEtag: null,
        gcalSyncStatus: "none",
        gcalError: null,
        updatedAt: stamp,
        gcalSyncedAt: stamp,
      })
      .where(eq(items.id, row.id));
    return "dropped";
  }

  if (orbitWins) return `repush:${row.id}`;

  const patch = itemPatchFromEvent(event, row.type);
  if (!patch) return "ignored";
  const next = {
    title: patch.title ?? row.title,
    dueAt: patch.dueAt !== undefined ? patch.dueAt : row.dueAt,
    startAt: patch.startAt !== undefined ? patch.startAt : row.startAt,
    endAt: patch.endAt !== undefined ? patch.endAt : row.endAt,
    allDay: patch.allDay,
  };
  const anchorBefore = (row.dueAt ?? row.startAt)?.getTime();
  const anchorAfter = (next.dueAt ?? next.startAt)?.getTime();
  const stamp = new Date();
  await db()
    .update(items)
    .set({
      ...next,
      // A new deadline restarts the reminder spacing, as for edits made in Orbit.
      ...(anchorBefore !== anchorAfter ? { reminderAnchorOn: localDateOf(ctx.now), snoozedUntil: null } : {}),
      gcalEtag: event.etag ?? row.gcalEtag,
      gcalSyncStatus: "synced",
      gcalError: null,
      updatedAt: stamp,
      gcalSyncedAt: stamp,
    })
    .where(eq(items.id, row.id));
  return "applied";
}

let lastPull = 0;
/** For page loads: pull at most every few minutes, after the response. */
export async function pullIfStale(ctx: { now: Date }, minutes = 5) {
  if (Date.now() - lastPull < minutes * 60_000) return;
  lastPull = Date.now();
  try {
    await pullCalendarChanges(ctx);
  } catch (error) {
    console.error("Calendar pull failed:", error);
  }
}

// ---------------------------------------------------------------------------
// The user's other Google events, greyed out in the Calendar view
// ---------------------------------------------------------------------------

const MAX_OTHER_CALENDARS = 10;
const otherEventsCache = new Map<string, { at: number; events: ExternalEvent[] }>();

/**
 * Events from the calendars ticked in Google Calendar (except Orbit's own) in the range.
 * Best effort: a failing calendar just shows nothing. Cached for two minutes.
 */
export async function listGoogleEventsInRange(range: { from: LocalDate; to: LocalDate }): Promise<ExternalEvent[]> {
  const conn = await activeCalendar();
  if (!conn || !(await getSettings()).showGcalEvents) return [];
  const key = `${conn.calendarId}|${range.from}|${range.to}`;
  const hit = otherEventsCache.get(key);
  if (hit && Date.now() - hit.at < 120_000) return hit.events;

  const client = calendarClient();
  try {
    const calendars = (await client.listCalendars("reader"))
      .filter((c) => c.selected && c.id !== conn.calendarId)
      .slice(0, MAX_OTHER_CALENDARS);
    const timeMin = startOfLocalDate(range.from);
    const timeMax = startOfLocalDate(addLocalDays(range.to, 1));
    const lists = await Promise.all(
      calendars.map(async (c) => {
        try {
          const raw = await client.listEvents(c.id, { timeMin, timeMax });
          return raw.map((e) => toExternalEvent(e, c.summary)).filter((e): e is ExternalEvent => e !== null);
        } catch (error) {
          console.error(`Couldn't read Google calendar ${c.summary}:`, error);
          return [];
        }
      }),
    );
    // Events added to Orbit from Google show as the Orbit item, not also greyed out.
    const added = await addedEventIds();
    const events = lists
      .flat()
      .filter((e) => !added.has(e.eventId))
      .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
    otherEventsCache.set(key, { at: Date.now(), events });
    return events;
  } catch (error) {
    if (!(error instanceof GoogleAuthRevokedError)) console.error("Couldn't list Google calendars:", error);
    return [];
  }
}

/** Items whose last push failed (shown in Settings). */
export async function countSyncFailures(): Promise<number> {
  const [row] = await db()
    .select({ n: sql<number>`count(*)::int` })
    .from(items)
    .where(and(eq(items.gcalSyncStatus, "error"), isNull(items.deletedAt)));
  return row?.n ?? 0;
}

/** Marks every linked event for re-push (e.g. after the pop-up setting changes). */
export async function markAllEventsDirty() {
  await db().update(items).set({ gcalSyncStatus: "pending" }).where(isNotNull(items.gcalEventId));
}

/**
 * Makes sure the connection has a target calendar: reuses an "Orbit" calendar the account
 * already owns (e.g. after reconnecting), otherwise creates one.
 */
export async function ensureCalendar(): Promise<{ id: string; name: string }> {
  const conn = await getConnection("calendar");
  if (!conn) throw new GoogleAuthRevokedError("Google Calendar isn't connected");
  if (conn.calendarId) return { id: conn.calendarId, name: conn.calendarName ?? APP_NAME };
  const client = calendarClient();
  const existing = (await client.listCalendars()).find((c) => c.summary === APP_NAME && c.accessRole === "owner");
  const target = existing ?? (await client.createCalendar(APP_NAME));
  await updateConnection("calendar", { calendarId: target.id, calendarName: target.summary });
  return { id: target.id, name: target.summary };
}

/**
 * After (re)connecting to a calendar that already has Orbit's events (disconnect forgets the
 * links but leaves the events): link each event back to its item instead of letting the
 * back-fill create a second copy. Extra copies of the same item are deleted. Returns the
 * number of events re-linked.
 */
export async function relinkCalendarEvents(): Promise<number> {
  const conn = await activeCalendar();
  if (!conn) return 0;
  const client = calendarClient();
  const events: RawEvent[] = [];
  let pageToken: string | undefined;
  do {
    const page = await client.listChanges(conn.calendarId, { pageToken });
    events.push(...page.items);
    pageToken = page.nextPageToken;
  } while (pageToken);

  const byItem = new Map<string, RawEvent[]>();
  for (const e of events) {
    const itemId = e.extendedProperties?.private?.orbitItemId;
    if (!itemId || e.status === "cancelled") continue;
    byItem.set(itemId, [...(byItem.get(itemId) ?? []), e]);
  }
  if (!byItem.size) return 0;
  const rows = await db()
    .select({ id: items.id, eventId: items.gcalEventId })
    .from(items)
    .where(inArray(items.id, [...byItem.keys()]));
  const known = new Map(rows.map((r) => [r.id, r.eventId]));

  let relinked = 0;
  for (const [itemId, copies] of byItem) {
    if (!known.has(itemId)) continue; // item hard-deleted: leave the event alone
    const current = known.get(itemId);
    const keep = copies.find((e) => e.id === current) ?? copies[0]!;
    for (const extra of copies) {
      if (extra.id !== keep.id) await client.deleteEvent(conn.calendarId, extra.id).catch(() => undefined);
    }
    if (current === keep.id) continue;
    // Pending (not synced) so the next sync rewrites the event from the item as it is now.
    await db()
      .update(items)
      .set({ gcalEventId: keep.id, gcalEtag: keep.etag ?? null, gcalSyncStatus: "pending", updatedAt: sql`${items.updatedAt}` })
      .where(eq(items.id, itemId));
    relinked++;
  }
  return relinked;
}

/** Writable calendars for the "use another calendar" picker. */
export async function listWritableCalendars() {
  if (!(await activeCalendar())) return [];
  const all = await calendarClient().listCalendars();
  return all.filter((c) => c.accessRole === "owner" || c.accessRole === "writer");
}

/** Switches the target calendar: moves Orbit's events by deleting them from the old one and re-pushing. */
export async function chooseCalendar(input: { id: string; name: string }, ctx: { now: Date }) {
  const conn = await activeCalendar();
  if (!conn || conn.calendarId === input.id) return;
  const linked = await db()
    .select({ eventId: items.gcalEventId })
    .from(items)
    .where(isNotNull(items.gcalEventId));
  const client = calendarClient();
  for (const { eventId } of linked) {
    await client.deleteEvent(conn.calendarId, eventId!).catch((e: unknown) => console.error("Old event not removed:", e));
  }
  await forgetCalendarEvents();
  await updateConnection("calendar", { calendarId: input.id, calendarName: input.name, calendarSyncToken: null });
  await syncDirty(ctx);
}
