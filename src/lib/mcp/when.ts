import { parseQuickAdd } from "@/lib/quick-add/parse";
import { instantFromLocal, startOfLocalDate } from "@/lib/time";

/**
 * Dates as Claude sends them: natural language ("next Friday 5pm", "tomorrow 2-4pm",
 * "27 Nov") resolved in India time, or ISO ("2026-11-27", "2026-11-27T17:00",
 * "2026-11-27T11:30:00Z"). Returns null when nothing date-like is found.
 */
export type When = { start: Date; end: Date | null; allDay: boolean; isRange: boolean };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_LOCAL = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2})?$/;
const ISO_ZONED = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/;

export function resolveWhen(text: string, now: Date): When | null {
  const t = text.trim();
  if (!t) return null;
  if (ISO_DATE.test(t)) return { start: startOfLocalDate(t), end: null, allDay: true, isRange: false };
  const local = ISO_LOCAL.exec(t);
  if (local) return { start: instantFromLocal(local[1]!, local[2]!), end: null, allDay: false, isRange: false };
  if (ISO_ZONED.test(t)) {
    const d = new Date(t);
    return Number.isNaN(d.getTime()) ? null : { start: d, end: null, allDay: false, isRange: false };
  }
  // Reuse quick add's parser (chrono, India time, day-first) on a dummy title.
  const parsed = parseQuickAdd(`x ${t}`, { now, areaSlugs: [] });
  const start = parsed.type === "event" ? parsed.startAt : parsed.dueAt;
  if (!start) return null;
  return { start, end: parsed.endAt, allDay: parsed.allDay, isRange: parsed.type === "event" && parsed.endAt !== null };
}

/** "every monday", "daily", "every 2 weeks"… or a raw RRULE ("FREQ=WEEKLY;BYDAY=MO"). */
export function resolveRepeat(text: string, now: Date): string | null {
  const t = text.trim();
  if (!t) return null;
  if (/^FREQ=/i.test(t)) return t.toUpperCase();
  return parseQuickAdd(`x ${t}`, { now, areaSlugs: [] }).rrule;
}
