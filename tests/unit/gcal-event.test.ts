import { describe, expect, it } from "vitest";
import { isSyncable, itemToEvent, type SyncableItem } from "@/lib/gcal/event";

const ist = (iso: string) => new Date(`${iso}+05:30`);
const base: SyncableItem = {
  id: "11111111-1111-1111-1111-111111111111",
  type: "task",
  title: "DBMS assignment",
  notes: null,
  status: "todo",
  dueAt: ist("2026-11-27T23:59:00"),
  startAt: null,
  endAt: null,
  allDay: false,
  rrule: null,
  deletedAt: null,
};
const opts = { popups: false, appUrl: "http://localhost:3000/" };

describe("isSyncable", () => {
  it("needs a live, dated, non-template, non-dropped item", () => {
    expect(isSyncable(base)).toBe(true);
    expect(isSyncable({ ...base, dueAt: null })).toBe(false);
    expect(isSyncable({ ...base, deletedAt: new Date() })).toBe(false);
    expect(isSyncable({ ...base, rrule: "FREQ=WEEKLY" })).toBe(false);
    expect(isSyncable({ ...base, status: "dropped" })).toBe(false);
    expect(isSyncable({ ...base, status: "done" })).toBe(true);
  });
});

describe("itemToEvent", () => {
  it("turns a timed deadline into a 30-minute block at the due time", () => {
    const e = itemToEvent(base, opts)!;
    expect(e.summary).toBe("Due: DBMS assignment");
    expect(e.start).toEqual({ dateTime: "2026-11-27T18:29:00.000Z", timeZone: "Asia/Kolkata" });
    expect(e.end).toEqual({ dateTime: "2026-11-27T18:59:00.000Z", timeZone: "Asia/Kolkata" });
    expect(e.transparency).toBe("transparent");
    expect(e.reminders).toEqual({ useDefault: false, overrides: [] });
    expect(e.extendedProperties.private.orbitItemId).toBe(base.id);
    expect(e.description).toBe(`Open in Orbit: http://localhost:3000/today?item=${base.id}`);
  });

  it("uses dates (end exclusive) for all-day items, including multi-day events", () => {
    const task = itemToEvent({ ...base, dueAt: ist("2026-11-27T00:00:00"), allDay: true }, opts)!;
    expect(task.start).toEqual({ date: "2026-11-27" });
    expect(task.end).toEqual({ date: "2026-11-28" });

    const fest = itemToEvent(
      {
        ...base,
        type: "event",
        title: "Oasis",
        dueAt: null,
        startAt: ist("2026-12-04T00:00:00"),
        endAt: ist("2026-12-06T00:00:00"),
        allDay: true,
      },
      opts,
    )!;
    expect(fest.summary).toBe("Oasis");
    expect(fest.start).toEqual({ date: "2026-12-04" });
    expect(fest.end).toEqual({ date: "2026-12-07" });
    expect(fest.transparency).toBe("opaque");
  });

  it("keeps an event's own end, or makes it an hour long", () => {
    const withEnd = itemToEvent(
      { ...base, type: "event", dueAt: null, startAt: ist("2026-11-25T14:00:00"), endAt: ist("2026-11-25T16:00:00") },
      opts,
    )!;
    expect(withEnd.end).toEqual({ dateTime: "2026-11-25T10:30:00.000Z", timeZone: "Asia/Kolkata" });
    const noEnd = itemToEvent({ ...base, type: "event", dueAt: null, startAt: ist("2026-11-25T14:00:00") }, opts)!;
    expect(noEnd.end).toEqual({ dateTime: "2026-11-25T09:30:00.000Z", timeZone: "Asia/Kolkata" });
  });

  it("marks done items with a tick and adds pop-ups only when switched on", () => {
    expect(itemToEvent({ ...base, status: "done" }, opts)!.summary).toBe("✓ Due: DBMS assignment");
    expect(itemToEvent(base, { ...opts, popups: true })!.reminders.overrides).toEqual([{ method: "popup", minutes: 60 }]);
    expect(itemToEvent({ ...base, allDay: true }, { ...opts, popups: true })!.reminders.overrides).toEqual([
      { method: "popup", minutes: 900 },
    ]);
  });

  it("puts notes above the link and returns null for unsyncable items", () => {
    expect(itemToEvent({ ...base, notes: "  Chapters 3-5  " }, opts)!.description).toMatch(/^Chapters 3-5\n\nOpen in Orbit: /);
    expect(itemToEvent({ ...base, dueAt: null }, opts)).toBeNull();
  });
});
