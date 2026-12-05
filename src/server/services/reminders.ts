import "server-only";
import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { env } from "@/lib/env";
import { buildReminderMessages, toTelegramText, type DueItem, type ReminderMessage } from "@/lib/reminders/message";
import {
  DEFAULT_CONSTANTS,
  remindsOn,
  upcomingReminders,
  type ReminderConstants,
  type ReminderInput,
  type ReminderOverride,
} from "@/lib/reminders/schedule";
import { localDateOf, localParts, type LocalDate } from "@/lib/time";
import { itemRemindersSchema, reminderSettingsSchema } from "@/lib/validation/reminders";
import { db, schema } from "../db";
import { NotFoundError, ValidationError } from "../errors";
import { sendPushToAll } from "./notify";
import { getSettings, updateSettings, type Settings } from "./settings";
import { itemButtons, sendTelegram } from "./telegram";

/**
 * The daily reminder run (docs/REMINDERS.md). Called by the tick every 15 minutes; it does
 * something only once the configured time has passed and today's run hasn't happened.
 *
 * Exactly once: the `reminder_runs` row for today is the lock (unique date), and each
 * (item, day, channel) is claimed in `reminder_log` before sending. A delivery that reaches
 * no device releases its claims so the next tick retries; one that reached any device stays.
 * Missed days are never replayed — a late run sends today's state.
 */

const { items, reminderRuns, reminderLog } = schema;
type ItemRow = typeof items.$inferSelect;

/** A run stuck in "running" this long (crashed instance) may be taken over. */
const STALE_RUN_MS = 10 * 60_000;

export function overrideOf(row: Pick<ItemRow, "reminderMode" | "reminderConfig">): ReminderOverride {
  const config = row.reminderConfig;
  if (row.reminderMode === "off") return { mode: "off" };
  if (row.reminderMode === "custom" && config && "daysBefore" in config) {
    return { mode: "custom", daysBefore: config.daysBefore };
  }
  if (row.reminderMode === "daily_from" && config && "from" in config) {
    return { mode: "daily_from", daysBefore: config.from };
  }
  return { mode: "auto" };
}

export function constantsOf(settings: Pick<Settings, "reminderConstants">): ReminderConstants {
  return { ...DEFAULT_CONSTANTS, ...settings.reminderConstants };
}

export function reminderInputFor(
  row: Pick<ItemRow, "type" | "status" | "dueAt" | "startAt" | "reminderAnchorOn" | "snoozedUntil" | "reminderMode" | "reminderConfig">,
  constants: ReminderConstants,
): ReminderInput {
  const at = row.type === "task" ? row.dueAt : row.startAt;
  return {
    type: row.type,
    status: row.status,
    anchorOn: row.reminderAnchorOn,
    dueOn: at ? localDateOf(at) : null,
    snoozedUntil: row.snoozedUntil,
    override: overrideOf(row),
    constants,
  };
}

/** For the item sheet: the next reminder days. */
export async function upcomingFor(
  row: Parameters<typeof reminderInputFor>[0],
  ctx: { now: Date },
  limit = 6,
): Promise<LocalDate[]> {
  const settings = await getSettings();
  return upcomingReminders(reminderInputFor(row, constantsOf(settings)), localDateOf(ctx.now), limit);
}

/** Open, dated, live items that should be in `day`'s reminder. */
export async function itemsToRemind(day: LocalDate, settings: Settings): Promise<DueItem[]> {
  const rows = await db()
    .select()
    .from(items)
    .where(
      and(
        isNull(items.deletedAt),
        isNull(items.rrule),
        inArray(items.status, ["todo", "in_progress"]),
        or(sql`${items.dueAt} is not null`, sql`${items.startAt} is not null`),
      ),
    );
  const constants = constantsOf(settings);
  return rows
    .filter((row) => remindsOn(reminderInputFor(row, constants), day))
    .map((row) => {
      const at = (row.type === "task" ? row.dueAt : row.startAt)!;
      return { id: row.id, title: row.title, type: row.type, at, allDay: row.allDay, dueOn: localDateOf(at) };
    });
}

type Channel = {
  /** Orbit never sends email (the user's rule, 2026-12-03); the DB enum still lists it. */
  name: "push" | "telegram";
  label: string;
  nowhereNote: string;
  /** reached = devices/chats that accepted it; nowhere = nothing set up to send to. */
  send: (message: ReminderMessage) => Promise<{ reached: number; nowhere: boolean }>;
};

const pushChannel: Channel = {
  name: "push",
  label: "Push",
  nowhereNote: "No devices have notifications switched on.",
  async send(message) {
    const r = await sendPushToAll(message);
    return { reached: r.delivered, nowhere: r.devices === 0 };
  },
};

const telegramChannel: Channel = {
  name: "telegram",
  label: "Telegram",
  nowhereNote: "Telegram isn't linked.",
  async send(message) {
    const ok = await sendTelegram(
      toTelegramText(message, env().BETTER_AUTH_URL),
      message.itemId ? itemButtons(message.itemId) : undefined,
    );
    return { reached: ok ? 1 : 0, nowhere: false };
  },
};

export type RunResult =
  | { status: "not_yet" | "already_done" | "in_progress" }
  | { status: "done" | "failed"; date: LocalDate; items: number; messages: number; delivered: number; note?: string };

/** Has the configured reminder time (IST) passed today? */
export function reminderTimeReached(now: Date, reminderTime: string): boolean {
  return localParts(now).time >= reminderTime.slice(0, 5);
}

async function claimRun(day: LocalDate, now: Date): Promise<boolean> {
  const [created] = await db()
    .insert(reminderRuns)
    .values({ localDate: day, status: "running", startedAt: now })
    .onConflictDoNothing()
    .returning({ id: reminderRuns.id });
  if (created) return true;
  // Retry a failed run, or take over one that crashed mid-way.
  const [taken] = await db()
    .update(reminderRuns)
    .set({ status: "running", startedAt: now, finishedAt: null })
    .where(
      and(
        eq(reminderRuns.localDate, day),
        or(
          eq(reminderRuns.status, "failed"),
          and(eq(reminderRuns.status, "running"), lt(reminderRuns.startedAt, new Date(now.getTime() - STALE_RUN_MS))),
        ),
      ),
    )
    .returning({ id: reminderRuns.id });
  return Boolean(taken);
}

async function finishRun(day: LocalDate, status: "done" | "failed", summary: Record<string, unknown>) {
  await db()
    .update(reminderRuns)
    .set({ status, finishedAt: new Date(), summary })
    .where(eq(reminderRuns.localDate, day));
}

/**
 * True from the configured reminder time until today's run is done: lets once-a-day jobs
 * (Google Calendar suggestions) run in the same tick, just before the reminders.
 */
export async function dailyRunPending(ctx: { now: Date }): Promise<boolean> {
  const settings = await getSettings();
  if (!reminderTimeReached(ctx.now, settings.reminderTime)) return false;
  const [existing] = await db().select().from(reminderRuns).where(eq(reminderRuns.localDate, localDateOf(ctx.now)));
  return existing?.status !== "done";
}

export async function runDailyReminders(ctx: { now: Date }): Promise<RunResult> {
  const settings = await getSettings();
  const day = localDateOf(ctx.now);
  if (!reminderTimeReached(ctx.now, settings.reminderTime)) return { status: "not_yet" };

  const [existing] = await db().select().from(reminderRuns).where(eq(reminderRuns.localDate, day));
  if (existing?.status === "done") return { status: "already_done" };
  if (!(await claimRun(day, ctx.now))) return { status: "in_progress" };

  try {
    const due = await itemsToRemind(day, settings);
    let messages = 0;
    let delivered = 0;
    let failed = false;
    const notes: string[] = [];

    // Each channel claims (item, day, channel) first; only what it claimed is sent.
    const channels: Channel[] = [];
    if (settings.channelPush) channels.push(pushChannel);
    if (settings.channelTelegram && settings.telegramChatId) channels.push(telegramChannel);

    for (const channel of channels) {
      if (!due.length) break;
      const claimed = await db()
        .insert(reminderLog)
        .values(due.map((i) => ({ itemId: i.id, localDate: day, channel: channel.name, sentAt: ctx.now })))
        .onConflictDoNothing()
        .returning({ itemId: reminderLog.itemId });
      const claimedIds = new Set(claimed.map((c) => c.itemId));
      const toSend = due.filter((i) => claimedIds.has(i.id));
      if (!toSend.length) continue;
      let reached = 0;
      let nowhere = false;
      for (const message of buildReminderMessages(toSend, { combined: settings.remindersCombined, today: day })) {
        const result = await channel.send(message);
        messages++;
        reached += result.reached;
        if (result.nowhere) nowhere = true;
      }
      delivered += reached;
      if (nowhere && reached === 0) {
        notes.push(channel.nowhereNote);
      } else if (reached === 0) {
        // Reached nobody: release the claims so the next tick tries again.
        failed = true;
        await db()
          .delete(reminderLog)
          .where(
            and(
              eq(reminderLog.localDate, day),
              eq(reminderLog.channel, channel.name),
              inArray(reminderLog.itemId, toSend.map((i) => i.id)),
            ),
          );
        notes.push(`${channel.label} didn't go through; will retry.`);
      }
    }

    const summary = { items: due.length, messages, delivered, note: notes.join(" ") || undefined };
    await finishRun(day, failed ? "failed" : "done", summary);
    return { status: failed ? "failed" : "done", date: day, ...summary };
  } catch (error) {
    await finishRun(day, "failed", { error: error instanceof Error ? error.message : String(error) });
    throw error;
  }
}

/** Settings → "Send test notification". */
export async function sendTestNotification() {
  return sendPushToAll({
    title: "Test notification",
    body: "Notifications work on this device. Reminders arrive once a day at your chosen time.",
    tag: "test",
    url: "/settings",
  });
}

export async function sendTestTelegram() {
  const ok = await sendTelegram(
    ["<b>Test message</b>", "Telegram reminders work. They arrive once a day at your chosen time."].join("\n"),
  );
  if (!ok) throw new ValidationError("Couldn't send to Telegram. Is the chat still linked?");
}

/** Last few runs, for Settings. */
export async function recentRuns(limit = 5) {
  return db()
    .select()
    .from(reminderRuns)
    .orderBy(sql`${reminderRuns.localDate} desc`)
    .limit(limit);
}

// ---------------------------------------------------------------------------
// Settings and per-item overrides
// ---------------------------------------------------------------------------

export async function updateReminderSettings(input: unknown) {
  const parsed = reminderSettingsSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? "Check the reminder settings");
  const { reminderTime, remindersCombined, channelPush, constants } = parsed.data;
  return updateSettings({ reminderTime, remindersCombined, channelPush, reminderConstants: constants });
}

/** Auto / off / custom days / daily from N days before. */
export async function setItemReminders(input: unknown, ctx: { now: Date }) {
  const parsed = itemRemindersSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? "Check the reminder choice");
  const data = parsed.data;
  const reminderConfig =
    data.mode === "custom" ? { daysBefore: data.daysBefore } : data.mode === "daily_from" ? { from: data.daysBefore } : null;
  const [row] = await db()
    .update(items)
    .set({ reminderMode: data.mode, reminderConfig })
    .where(and(eq(items.id, data.id), isNull(items.deletedAt)))
    .returning();
  if (!row) throw new NotFoundError("That item doesn't exist (it may have been deleted)");
  return { mode: data.mode, upcoming: await upcomingFor(row, ctx) };
}

/** The sheet's "Reminders" section. */
export async function getItemReminders(id: string, ctx: { now: Date }) {
  const [row] = await db()
    .select()
    .from(items)
    .where(and(eq(items.id, id), isNull(items.deletedAt)));
  if (!row) throw new NotFoundError("That item doesn't exist (it may have been deleted)");
  return {
    mode: row.reminderMode,
    config: row.reminderConfig,
    snoozedUntil: row.snoozedUntil,
    upcoming: await upcomingFor(row, ctx),
  };
}
