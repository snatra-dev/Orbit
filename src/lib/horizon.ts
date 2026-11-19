import { daysBetween, localDateOf } from "./time";

export const HORIZONS = ["today", "week", "month", "long"] as const;
export type Horizon = (typeof HORIZONS)[number];

export const HORIZON_LABELS: Record<Horizon, string> = {
  today: "Today",
  week: "This week",
  month: "This month",
  long: "Long term",
};

/** Upper bound (days from today, inclusive) of each horizon. */
const WEEK_DAYS = 7;
const MONTH_DAYS = 31;

/**
 * Horizon from a date, in IST calendar days:
 * overdue or today → today, 1–7 days → week, 8–31 days → month, later → long.
 * No date → null (shown as "No date").
 */
export function horizonFor(when: Date | null, now: Date): Horizon | null {
  if (!when) return null;
  const days = daysBetween(localDateOf(now), localDateOf(when));
  if (days <= 0) return "today";
  if (days <= WEEK_DAYS) return "week";
  if (days <= MONTH_DAYS) return "month";
  return "long";
}

export type HorizonInput = {
  type: "task" | "event";
  dueAt: Date | null;
  startAt: Date | null;
  horizonPin: Horizon | null;
};

/** The date that places an item in time: a task's deadline or an event's start. */
export function anchorDate(item: Pick<HorizonInput, "type" | "dueAt" | "startAt">): Date | null {
  return item.type === "event" ? item.startAt : item.dueAt;
}

/** A manual pin wins; otherwise computed from the date at read time. */
export function effectiveHorizon(item: HorizonInput, now: Date): Horizon | null {
  return item.horizonPin ?? horizonFor(anchorDate(item), now);
}
