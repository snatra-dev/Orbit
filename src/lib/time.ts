import { TZDate } from "@date-fns/tz";
import { addDays, differenceInCalendarDays, format } from "date-fns";
import { APP_TIMEZONE } from "./config";

/**
 * All "what day/hour is it" logic goes through this module (see CLAUDE.md → Timezone).
 * Callers pass `now` in, so services and tests stay deterministic.
 * A "local date" is a `YYYY-MM-DD` string for a calendar day in Asia/Kolkata.
 */
export type LocalDate = string;

export function inAppZone(instant: Date): TZDate {
  return new TZDate(instant.getTime(), APP_TIMEZONE);
}

/** The calendar day (IST) an instant falls on. */
export function localDateOf(instant: Date): LocalDate {
  return format(inAppZone(instant), "yyyy-MM-dd");
}

/** Midnight IST at the start of a local date, as a real instant. */
export function startOfLocalDate(date: LocalDate): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(new TZDate(y!, m! - 1, d!, APP_TIMEZONE).getTime());
}

/** An IST wall-clock date (+ optional `HH:mm`) as a real instant. No time → midnight. */
export function instantFromLocal(date: LocalDate, time: string | null): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = (time ?? "00:00").split(":").map(Number);
  return new Date(new TZDate(y!, m! - 1, d!, hh!, mm!, APP_TIMEZONE).getTime());
}

/** IST wall-clock parts of an instant, for form fields. */
export function localParts(instant: Date): { date: LocalDate; time: string } {
  const z = inAppZone(instant);
  return { date: format(z, "yyyy-MM-dd"), time: format(z, "HH:mm") };
}

/** Whole calendar days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: LocalDate, to: LocalDate): number {
  return differenceInCalendarDays(parseLocal(to), parseLocal(from));
}

export function addLocalDays(date: LocalDate, days: number): LocalDate {
  return format(addDays(parseLocal(date), days), "yyyy-MM-dd");
}

/** Day of the week of a local date: 0 = Sunday … 6 = Saturday. */
export function weekdayOf(date: LocalDate): number {
  return parseLocal(date).getDay();
}

/** Plain-calendar Date for a local date, only for date-fns arithmetic. */
function parseLocal(date: LocalDate): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y!, m! - 1, d!);
}
