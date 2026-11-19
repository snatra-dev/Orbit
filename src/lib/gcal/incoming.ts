import { addLocalDays, startOfLocalDate } from "@/lib/time";

/**
 * Pure rules for data coming *from* Google Calendar: edits to Orbit's own events (pull
 * sync) and the user's other events, shown greyed out in the Calendar view.
 */

type EventTime = { date?: string; dateTime?: string };
export type IncomingEvent = {
  id: string;
  status?: string;
  summary?: string;
  htmlLink?: string;
  start?: EventTime;
  end?: EventTime;
  recurrence?: string[];
  extendedProperties?: { private?: Record<string, string> };
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Start/end as instants; all-day ends become the last day (inclusive), Orbit's convention. */
function times(e: IncomingEvent): { start: Date; end: Date | null; allDay: boolean } | null {
  if (e.start?.date && DATE.test(e.start.date)) {
    const start = startOfLocalDate(e.start.date);
    const lastDay = e.end?.date && DATE.test(e.end.date) ? addLocalDays(e.end.date, -1) : e.start.date;
    const end = startOfLocalDate(lastDay);
    return { start, end: end > start ? end : null, allDay: true };
  }
  if (e.start?.dateTime) {
    const start = new Date(e.start.dateTime);
    if (Number.isNaN(start.getTime())) return null;
    const end = e.end?.dateTime ? new Date(e.end.dateTime) : null;
    return { start, end: end && end > start ? end : null, allDay: false };
  }
  return null;
}

/** The title Orbit wrote is "✓ Due: X"; read X back. */
export function titleFromSummary(summary: string | undefined, type: "task" | "event"): string | null {
  let title = (summary ?? "").trim().replace(/^✓\s*/, "");
  if (type === "task") title = title.replace(/^Due:\s*/i, "");
  title = title.trim();
  return title ? title.slice(0, 300) : null;
}

export type ItemPatchFromEvent = {
  title?: string;
  dueAt?: Date | null;
  startAt?: Date | null;
  endAt?: Date | null;
  allDay: boolean;
};

/**
 * What an edit in Google Calendar means for the item. A task's deadline is the start of its
 * block (see event.ts); an event keeps its start and end. Null if the event is unreadable.
 */
export function itemPatchFromEvent(e: IncomingEvent, type: "task" | "event"): ItemPatchFromEvent | null {
  const t = times(e);
  if (!t) return null;
  const title = titleFromSummary(e.summary, type) ?? undefined;
  if (type === "task") return { title, dueAt: t.start, allDay: t.allDay };
  return { title, startAt: t.start, endAt: t.end, allDay: t.allDay };
}

/** Someone else's event (or the user's own, outside Orbit), shown greyed out. */
export type ExternalEvent = {
  id: string;
  title: string;
  calendar: string;
  link: string | null;
  // Shaped like an item so the calendar's day-grouping works on both.
  type: "event";
  dueAt: null;
  startAt: Date;
  endAt: Date | null;
  allDay: boolean;
};

export function toExternalEvent(e: IncomingEvent, calendar: string): ExternalEvent | null {
  if (e.status === "cancelled") return null;
  if (e.extendedProperties?.private?.orbitItemId) return null; // Orbit's own, already shown
  const t = times(e);
  if (!t) return null;
  return {
    id: `${calendar}:${e.id}`,
    title: e.summary?.trim() || "(busy)",
    calendar,
    link: e.htmlLink ?? null,
    type: "event",
    dueAt: null,
    startAt: t.start,
    endAt: t.end,
    allDay: t.allDay,
  };
}
