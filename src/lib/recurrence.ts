import { addLocalDays, weekdayOf, type LocalDate } from "./time";

/**
 * Repeat rules. Stored as a small, standard RRULE subset so they stay readable and
 * portable (e.g. `FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE`), but expanded here on IST
 * calendar dates — no timezone maths, no library.
 *
 * Supported: FREQ=DAILY|WEEKLY|MONTHLY, INTERVAL, BYDAY (weekly only), UNTIL (a date),
 * COUNT. Monthly repeats on the start date's day of the month and skips months that
 * don't have that day (like RFC 5545).
 */
export const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export const WEEKDAY_SHORT: Record<Weekday, string> = {
  MO: "Mon",
  TU: "Tue",
  WE: "Wed",
  TH: "Thu",
  FR: "Fri",
  SA: "Sat",
  SU: "Sun",
};

export type Freq = "daily" | "weekly" | "monthly";

export type Recurrence = {
  freq: Freq;
  interval: number;
  /** Weekly only. Empty = the start date's weekday. Always in Monday-first order. */
  byDay: Weekday[];
  until: LocalDate | null;
  count: number | null;
};

/** Upper bound on generated dates, so a bad rule can't loop forever. */
const MAX_STEPS = 5000;

export function weekdayCode(date: LocalDate): Weekday {
  // weekdayOf: 0 = Sunday … 6 = Saturday.
  return WEEKDAYS[(weekdayOf(date) + 6) % 7]!;
}

export function parseRRule(raw: string): Recurrence {
  const parts = new Map<string, string>();
  for (const piece of raw.replace(/^RRULE:/i, "").split(";")) {
    const [key, value] = piece.split("=");
    if (key && value) parts.set(key.trim().toUpperCase(), value.trim().toUpperCase());
  }
  const freq = ({ DAILY: "daily", WEEKLY: "weekly", MONTHLY: "monthly" } as const)[
    parts.get("FREQ") as "DAILY" | "WEEKLY" | "MONTHLY"
  ];
  if (!freq) throw new Error(`Unsupported repeat rule: ${raw}`);

  const interval = Number(parts.get("INTERVAL") ?? "1");
  if (!Number.isInteger(interval) || interval < 1 || interval > 365) {
    throw new Error("Repeat interval must be a whole number from 1 to 365");
  }

  const byDayRaw = parts.get("BYDAY");
  const byDay = byDayRaw ? byDayRaw.split(",").map((d) => d.trim()) : [];
  if (!byDay.every((d): d is Weekday => (WEEKDAYS as readonly string[]).includes(d))) {
    throw new Error("Repeat days must be MO, TU, WE, TH, FR, SA or SU");
  }
  if (byDay.length && freq !== "weekly") throw new Error("Repeat days only work with weekly repeats");

  const untilRaw = parts.get("UNTIL");
  let until: LocalDate | null = null;
  if (untilRaw) {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(untilRaw);
    if (!m) throw new Error("UNTIL must be a date like 20270430");
    until = `${m[1]}-${m[2]}-${m[3]}`;
  }

  const countRaw = parts.get("COUNT");
  const count = countRaw ? Number(countRaw) : null;
  if (count !== null && (!Number.isInteger(count) || count < 1 || count > 1000)) {
    throw new Error("COUNT must be a whole number from 1 to 1000");
  }

  return {
    freq,
    interval,
    byDay: WEEKDAYS.filter((d) => byDay.includes(d)),
    until,
    count,
  };
}

export function isValidRRule(raw: string): boolean {
  try {
    parseRRule(raw);
    return true;
  } catch {
    return false;
  }
}

export function formatRRule(rule: Recurrence): string {
  const parts = [`FREQ=${rule.freq.toUpperCase()}`, `INTERVAL=${rule.interval}`];
  if (rule.freq === "weekly" && rule.byDay.length) {
    parts.push(`BYDAY=${WEEKDAYS.filter((d) => rule.byDay.includes(d)).join(",")}`);
  }
  if (rule.until) parts.push(`UNTIL=${rule.until.replaceAll("-", "")}`);
  if (rule.count) parts.push(`COUNT=${rule.count}`);
  return parts.join(";");
}

function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}

/** "Every week on Mon, Wed", "Every 2 days", "Every month on the 15th · until 30 Apr". */
export function describeRecurrence(rule: Recurrence, start?: LocalDate): string {
  const unit = { daily: "day", weekly: "week", monthly: "month" }[rule.freq];
  let text = rule.interval === 1 ? `Every ${unit}` : `Every ${rule.interval} ${unit}s`;
  if (rule.freq === "weekly") {
    const days = rule.byDay.length ? rule.byDay : start ? [weekdayCode(start)] : [];
    const weekdays = WEEKDAYS.slice(0, 5);
    if (days.length === 5 && weekdays.every((d) => days.includes(d)) && rule.interval === 1) {
      text = "Every weekday";
    } else if (days.length === 7 && rule.interval === 1) {
      text = "Every day";
    } else if (days.length) {
      text += ` on ${days.map((d) => WEEKDAY_SHORT[d]).join(", ")}`;
    }
  }
  if (rule.freq === "monthly" && start) text += ` on the ${ordinal(Number(start.slice(8, 10)))}`;
  if (rule.until) {
    const [y, m, d] = rule.until.split("-").map(Number);
    const month = new Date(y!, m! - 1, d!).toLocaleString("en-GB", { month: "short" });
    text += ` · until ${d} ${month}`;
  }
  if (rule.count) text += ` · ${rule.count} times`;
  return text;
}

function daysInMonth(year: number, month1: number): number {
  return new Date(year, month1, 0).getDate();
}

/**
 * The series' dates within [from, to] (inclusive). `start` is the first occurrence and
 * anchors the interval, the weekday (weekly without BYDAY) and the day of month.
 * COUNT is counted from `start`, so it holds no matter which window is asked for.
 */
export function occurrencesBetween(
  rule: Recurrence,
  start: LocalDate,
  from: LocalDate,
  to: LocalDate,
): LocalDate[] {
  const out: LocalDate[] = [];
  let produced = 0;
  const last = rule.until && rule.until < to ? rule.until : to;

  /** Returns false when the series is over (past `last` or COUNT reached). */
  const emit = (date: LocalDate): boolean => {
    if (date < start) return true;
    if (date > last) return false;
    if (rule.count !== null && produced >= rule.count) return false;
    produced++;
    if (date >= from) out.push(date);
    return true;
  };

  if (rule.freq === "daily") {
    for (let i = 0; i < MAX_STEPS; i++) {
      if (!emit(addLocalDays(start, i * rule.interval))) break;
    }
  } else if (rule.freq === "weekly") {
    const days = rule.byDay.length ? rule.byDay : [weekdayCode(start)];
    const offsets = days.map((d) => WEEKDAYS.indexOf(d));
    const weekStart = addLocalDays(start, -WEEKDAYS.indexOf(weekdayCode(start)));
    outer: for (let w = 0; w < MAX_STEPS; w++) {
      const monday = addLocalDays(weekStart, w * 7 * rule.interval);
      if (monday > last) break;
      for (const offset of offsets) {
        if (!emit(addLocalDays(monday, offset))) break outer;
      }
    }
  } else {
    const [y, m, d] = start.split("-").map(Number) as [number, number, number];
    for (let i = 0; i < MAX_STEPS; i++) {
      const monthIndex = m - 1 + i * rule.interval;
      const year = y + Math.floor(monthIndex / 12);
      const month1 = (monthIndex % 12) + 1;
      const first = `${year}-${String(month1).padStart(2, "0")}-01`;
      if (first > last) break;
      if (d > daysInMonth(year, month1)) continue;
      if (!emit(`${year}-${String(month1).padStart(2, "0")}-${String(d).padStart(2, "0")}`)) break;
    }
  }
  return out;
}

/** The first series date on or after `start` (BYDAY may not include start's weekday). */
export function firstOccurrence(rule: Recurrence, start: LocalDate): LocalDate | null {
  return occurrencesBetween(rule, start, start, addLocalDays(start, 400))[0] ?? null;
}
