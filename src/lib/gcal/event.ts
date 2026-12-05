import { APP_NAME, APP_TIMEZONE } from "@/lib/config";
import { addLocalDays, localDateOf } from "@/lib/time";

/**
 * Pure mapping from an item to a Google Calendar event body (Calendar API v3 `Event`).
 * Kept free of I/O so the rules are unit-tested; the sync service decides when to call it.
 */

export type SyncableItem = {
  id: string;
  type: "task" | "event";
  title: string;
  notes: string | null;
  status: "todo" | "in_progress" | "done" | "dropped";
  dueAt: Date | null;
  startAt: Date | null;
  endAt: Date | null;
  allDay: boolean;
  rrule: string | null;
  deletedAt: Date | null;
  /** `gcal` = added from the user's own Google calendar: it's already there, never copied. */
  source?: string;
};

type EventTime = { date: string } | { dateTime: string; timeZone: string };

export type GcalEventBody = {
  summary: string;
  description: string;
  start: EventTime;
  end: EventTime;
  transparency: "opaque" | "transparent";
  reminders: { useDefault: false; overrides: { method: "popup"; minutes: number }[] };
  extendedProperties: { private: { orbitItemId: string } };
};

/** A task's calendar block: it starts at the deadline and lasts this long. */
export const TASK_BLOCK_MINUTES = 30;
/** Timed events without an end time get this length. */
export const DEFAULT_EVENT_MINUTES = 60;
/** Pop-up timing when Google pop-ups are switched on. */
export const POPUP_MINUTES = { timed: 60, allDay: 15 * 60 } as const; // all-day: 09:00 the day before

/** Whether an item should have a calendar event at all. */
export function isSyncable(item: SyncableItem): boolean {
  if (item.deletedAt || item.rrule) return false; // deleted, or a hidden series template
  if (item.source === "gcal") return false; // came from Google Calendar: already there
  if (item.status === "dropped") return false;
  return Boolean(item.type === "task" ? item.dueAt : item.startAt);
}

const minutes = (n: number) => n * 60_000;

export function itemToEvent(
  item: SyncableItem,
  options: { popups: boolean; appUrl: string },
): GcalEventBody | null {
  if (!isSyncable(item)) return null;
  const start = (item.type === "task" ? item.dueAt : item.startAt)!;

  let range: { start: EventTime; end: EventTime };
  if (item.allDay) {
    const first = localDateOf(start);
    // All-day ends are stored as midnight of the last day (inclusive); Google's end date is exclusive.
    const last = item.type === "event" && item.endAt && item.endAt > start ? localDateOf(item.endAt) : first;
    range = { start: { date: first }, end: { date: addLocalDays(last, 1) } };
  } else {
    const end =
      item.type === "task"
        ? new Date(start.getTime() + minutes(TASK_BLOCK_MINUTES))
        : item.endAt && item.endAt > start
          ? item.endAt
          : new Date(start.getTime() + minutes(DEFAULT_EVENT_MINUTES));
    const at = (d: Date) => ({ dateTime: d.toISOString(), timeZone: APP_TIMEZONE });
    range = { start: at(start), end: at(end) };
  }

  const title = item.type === "task" ? `Due: ${item.title}` : item.title;
  const link = `${options.appUrl.replace(/\/$/, "")}/today?item=${item.id}`;
  const notes = item.notes?.trim();

  return {
    summary: item.status === "done" ? `✓ ${title}` : title,
    description: [notes ? notes.slice(0, 6000) : null, `Open in ${APP_NAME}: ${link}`].filter(Boolean).join("\n\n"),
    ...range,
    // Deadlines shouldn't make you look busy; real events should.
    transparency: item.type === "task" ? "transparent" : "opaque",
    reminders: {
      useDefault: false,
      overrides: options.popups
        ? [{ method: "popup", minutes: item.allDay ? POPUP_MINUTES.allDay : POPUP_MINUTES.timed }]
        : [],
    },
    extendedProperties: { private: { orbitItemId: item.id } },
  };
}
