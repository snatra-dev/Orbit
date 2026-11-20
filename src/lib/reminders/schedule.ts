import { addLocalDays, daysBetween, type LocalDate } from "@/lib/time";

/**
 * The reminder rule (docs/REMINDERS.md). Pure: dates in, dates out, all IST calendar days.
 * Nothing is stored — the daily run asks `remindsOn(item, today)` and the item sheet asks
 * `upcomingReminders(...)`, so changing a deadline or a constant needs no recompute step.
 */

export type ReminderConstants = {
  /** step = round(duration / divisor) */
  divisor: number;
  minStep: number;
  maxStep: number;
  /** At or below this many days: remind every day. */
  shortTaskDays: number;
  /** Keep reminding daily after the deadline until done (tasks only). */
  overdueDaily: boolean;
};

export const DEFAULT_CONSTANTS: ReminderConstants = {
  divisor: 4,
  minStep: 1,
  maxStep: 7,
  shortTaskDays: 3,
  overdueDaily: true,
};

export type ReminderOverride =
  | { mode: "auto" }
  | { mode: "custom"; daysBefore: number[] }
  | { mode: "daily_from"; daysBefore: number }
  | { mode: "off" };

export type ReminderInput = {
  type: "task" | "event";
  status: "todo" | "in_progress" | "done" | "dropped";
  /** Day the spacing counts from: creation, or the day the deadline last changed. */
  anchorOn: LocalDate;
  /** Deadline day (events: start day). Null = no reminders. */
  dueOn: LocalDate | null;
  snoozedUntil?: LocalDate | null;
  override?: ReminderOverride;
  constants?: ReminderConstants;
};

export function stepFor(durationDays: number, c: ReminderConstants = DEFAULT_CONSTANTS): number {
  return Math.min(c.maxStep, Math.max(c.minStep, Math.round(durationDays / c.divisor)));
}

/** Every reminder day up to and including the deadline (overdue days are open-ended, see remindsOn). */
export function scheduleBeforeDue(input: ReminderInput): LocalDate[] {
  const { anchorOn, dueOn } = input;
  if (!dueOn) return [];
  const c = input.constants ?? DEFAULT_CONSTANTS;
  const mode = input.override ?? { mode: "auto" };
  if (mode.mode === "off") return [];

  // Days-before values → dates; only after the anchor (the due day itself always counts).
  const toDates = (daysLeft: Iterable<number>) =>
    [...new Set(daysLeft)]
      .filter((d) => Number.isInteger(d) && d >= 0)
      .map((d) => addLocalDays(dueOn, -d))
      .filter((date) => date > anchorOn || date === dueOn)
      .sort();

  if (mode.mode === "custom") return toDates([0, ...mode.daysBefore]);
  if (mode.mode === "daily_from") return toDates(range(0, mode.daysBefore));

  const duration = daysBetween(anchorOn, dueOn);
  if (duration <= c.shortTaskDays) return toDates(range(0, Math.max(duration, 0)));
  const step = stepFor(duration, c);
  const checkpoints: number[] = [];
  for (let k = 2; k * step < duration; k++) checkpoints.push(k * step);
  return toDates([...checkpoints, ...range(0, step)]);
}

/** Should this item be in today's reminder? */
export function remindsOn(input: ReminderInput, day: LocalDate): boolean {
  if (input.status === "done" || input.status === "dropped" || !input.dueOn) return false;
  if ((input.override?.mode ?? "auto") === "off") return false;
  if (input.snoozedUntil && day < input.snoozedUntil) return false;
  if (day > input.dueOn) {
    const c = input.constants ?? DEFAULT_CONSTANTS;
    return input.type === "task" && c.overdueDaily;
  }
  return scheduleBeforeDue(input).includes(day);
}

/** The next `limit` reminder days from `today` on (for the item sheet). */
export function upcomingReminders(input: ReminderInput, today: LocalDate, limit = 8): LocalDate[] {
  if (input.status === "done" || input.status === "dropped") return [];
  if ((input.override?.mode ?? "auto") === "off") return [];
  const out = scheduleBeforeDue(input).filter(
    (d) => d >= today && !(input.snoozedUntil && d < input.snoozedUntil),
  );
  if (input.dueOn && input.type === "task" && (input.constants ?? DEFAULT_CONSTANTS).overdueDaily) {
    // Then daily while overdue: show a couple so it's clear it keeps going.
    let next = addLocalDays(input.dueOn, 1);
    if (next < today) next = today;
    while (out.length < limit && daysBetween(input.dueOn, next) <= 2 + Math.max(0, daysBetween(input.dueOn, today))) {
      if (!(input.snoozedUntil && next < input.snoozedUntil)) out.push(next);
      next = addLocalDays(next, 1);
    }
  }
  return out.slice(0, limit);
}

function range(from: number, to: number): number[] {
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
}
