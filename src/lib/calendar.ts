import { anchorDate } from "./horizon";
import { addLocalDays, daysBetween, localDateOf, weekdayOf, type LocalDate } from "./time";

/**
 * Calendar grids on IST local dates. Weeks start on Monday (as in India's academic
 * calendars). Pure functions; the page passes `today` in.
 */
export type CalendarView = "month" | "week";

export function isLocalDate(value: string | undefined): value is LocalDate {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  const probe = new Date(y, m - 1, d);
  return probe.getFullYear() === y && probe.getMonth() === m - 1 && probe.getDate() === d;
}

export function startOfWeek(date: LocalDate): LocalDate {
  return addLocalDays(date, -((weekdayOf(date) + 6) % 7));
}

export function weekDays(date: LocalDate): LocalDate[] {
  const monday = startOfWeek(date);
  return Array.from({ length: 7 }, (_, i) => addLocalDays(monday, i));
}

function firstOfMonth(date: LocalDate): LocalDate {
  return `${date.slice(0, 7)}-01`;
}

/** Shifts by whole months, clamping the day (31 Jan + 1 month → 28/29 Feb). */
export function addMonths(date: LocalDate, months: number): LocalDate {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(year, month, 0).getDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** The month as full Monday–Sunday weeks (5 or 6 rows), including spill-over days. */
export function monthGrid(date: LocalDate): LocalDate[][] {
  const first = firstOfMonth(date);
  const nextFirst = addMonths(first, 1);
  const weeks: LocalDate[][] = [];
  for (let monday = startOfWeek(first); monday < nextFirst; monday = addLocalDays(monday, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addLocalDays(monday, i)));
  }
  return weeks;
}

export function isSameMonth(a: LocalDate, b: LocalDate): boolean {
  return a.slice(0, 7) === b.slice(0, 7);
}

/** First and last day (inclusive) the view shows. */
export function visibleRange(view: CalendarView, date: LocalDate): { from: LocalDate; to: LocalDate } {
  if (view === "week") {
    const days = weekDays(date);
    return { from: days[0]!, to: days[6]! };
  }
  const grid = monthGrid(date);
  return { from: grid[0]![0]!, to: grid.at(-1)![6]! };
}

export function shiftView(view: CalendarView, date: LocalDate, direction: 1 | -1): LocalDate {
  return view === "week" ? addLocalDays(date, 7 * direction) : addMonths(firstOfMonth(date), direction);
}

type Dated = {
  type: "task" | "event";
  dueAt: Date | null;
  startAt: Date | null;
  endAt: Date | null;
  allDay: boolean;
};

/**
 * Days an item appears on: its date, or every day an event spans (an all-day event's
 * end is its last day; a timed event ending at midnight doesn't spill into the next day).
 */
export function daysOf(item: Dated): LocalDate[] {
  const at = anchorDate(item);
  if (!at) return [];
  const first = localDateOf(at);
  if (item.type !== "event" || !item.endAt) return [first];
  const endInstant = item.allDay ? item.endAt : new Date(item.endAt.getTime() - 1);
  const last = localDateOf(endInstant);
  const span = Math.min(Math.max(daysBetween(first, last), 0), 60);
  return Array.from({ length: span + 1 }, (_, i) => addLocalDays(first, i));
}

/** Items bucketed per day, keeping the incoming order (callers sort by time first). */
export function groupByDay<T extends Dated>(items: T[]): Map<LocalDate, T[]> {
  const map = new Map<LocalDate, T[]>();
  for (const item of items) {
    for (const day of daysOf(item)) map.set(day, [...(map.get(day) ?? []), item]);
  }
  return map;
}
