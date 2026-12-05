import "server-only";
import { and, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import { db, schema } from "../db";
import { pullCalendarChanges, syncDirty } from "./calendar-sync";
import { refreshCalendarSuggestions } from "./calendar-suggestions";
import { backfillEmails, scanGmailIfDue } from "./gmail";
import { dailyRunPending, runDailyReminders } from "./reminders";
import { materialiseAllSeries } from "./series";

/**
 * Everything the schedulers trigger (`/api/cron/tick`, every 15 min from Supabase pg_cron,
 * plus one daily Vercel cron as a backup). Each job is idempotent and isolated: one failing
 * doesn't stop the others.
 */

const { items, reminderLog, reminderRuns } = schema;
const PURGE_AFTER_DAYS = 30;
const LOG_KEEP_DAYS = 90;

type JobResult = { ok: true; result: unknown } | { ok: false; error: string };

async function job(fn: () => Promise<unknown>): Promise<JobResult> {
  try {
    return { ok: true, result: (await fn()) ?? null };
  } catch (error) {
    console.error("Tick job failed:", error);
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Hard-deletes items soft-deleted more than 30 days ago (keeps occurrences of a purged series). */
export async function purgeDeleted(ctx: { now: Date }) {
  const cutoff = new Date(ctx.now.getTime() - PURGE_AFTER_DAYS * 86_400_000);
  const old = await db()
    .select({ id: items.id })
    .from(items)
    .where(and(isNotNull(items.deletedAt), lt(items.deletedAt, cutoff)));
  if (old.length === 0) return { purged: 0 };
  const ids = old.map((r) => r.id);
  // A stopped series' template goes, but its finished occurrences must not cascade with it.
  await db()
    .update(items)
    .set({ seriesId: null })
    .where(and(inArray(items.seriesId, ids), isNull(items.deletedAt)));
  await db().delete(items).where(inArray(items.id, ids));
  const logCutoff = new Date(ctx.now.getTime() - LOG_KEEP_DAYS * 86_400_000);
  await db().delete(reminderLog).where(lt(reminderLog.sentAt, logCutoff));
  await db().delete(reminderRuns).where(lt(reminderRuns.startedAt, logCutoff));
  return { purged: ids.length };
}

export async function runTick(ctx: { now: Date }) {
  // Order: new occurrences and calendar edits first, so today's reminder sees them.
  const series = await job(() => materialiseAllSeries(ctx));
  const pull = await job(() => pullCalendarChanges(ctx));
  const push = await job(() => syncDirty(ctx));
  // Once a day, just before the reminders (user, 2026-12-06: they rarely change Google
  // Calendar). Scan now in the Inbox refreshes on demand.
  const calendarSuggestions = await job(async () => ((await dailyRunPending(ctx)) ? refreshCalendarSuggestions(ctx) : "not_due"));
  const reminders = await job(() => runDailyReminders(ctx));
  const purge = await job(() => purgeDeleted(ctx));
  // Last: it can be the slowest, and nothing above depends on it.
  const gmail = await job(() => scanGmailIfDue(ctx));
  // Older mail for All mail, only in ticks without a scan (Google's per-minute limit).
  const backfill = gmail.ok && gmail.result === null ? await job(() => backfillEmails(ctx)) : { ok: true as const, result: "skipped" };
  return { at: ctx.now.toISOString(), series, pull, push, calendarSuggestions, reminders, purge, gmail, backfill };
}
