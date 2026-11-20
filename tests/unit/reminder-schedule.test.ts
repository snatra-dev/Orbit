import { describe, expect, it } from "vitest";
import {
  DEFAULT_CONSTANTS,
  remindsOn,
  scheduleBeforeDue,
  stepFor,
  upcomingReminders,
  type ReminderInput,
} from "@/lib/reminders/schedule";
import { addLocalDays, daysBetween } from "@/lib/time";

const ANCHOR = "2026-11-20";
const task = (duration: number, extra: Partial<ReminderInput> = {}): ReminderInput => ({
  type: "task",
  status: "todo",
  anchorOn: ANCHOR,
  dueOn: addLocalDays(ANCHOR, duration),
  ...extra,
});
/** Schedule as "days left" numbers, largest first — the way docs/REMINDERS.md writes it. */
const daysLeft = (input: ReminderInput) =>
  scheduleBeforeDue(input)
    .map((d) => daysBetween(d, input.dueOn!))
    .sort((a, b) => b - a);

describe("worked examples (docs/REMINDERS.md)", () => {
  it("3 days: every day", () => expect(daysLeft(task(3))).toEqual([2, 1, 0]));
  it("8 days: 6, 4, then daily from 2", () => expect(daysLeft(task(8))).toEqual([6, 4, 2, 1, 0]));
  it("20 days: 15, 10, then daily from 5 (the brief's example)", () =>
    expect(daysLeft(task(20))).toEqual([15, 10, 5, 4, 3, 2, 1, 0]));
  it("45 days: weekly, then the last week daily", () =>
    expect(daysLeft(task(45))).toEqual([42, 35, 28, 21, 14, 7, 6, 5, 4, 3, 2, 1, 0]));
  it("60 days: every 7 days, then daily for the last week", () =>
    expect(daysLeft(task(60))).toEqual([56, 49, 42, 35, 28, 21, 14, 7, 6, 5, 4, 3, 2, 1, 0]));
  it("90 days: 11 weekly checkpoints, then daily", () => {
    const left = daysLeft(task(90));
    expect(left.slice(0, 11)).toEqual([84, 77, 70, 63, 56, 49, 42, 35, 28, 21, 14]);
    expect(left).toHaveLength(19);
  });
});

describe("rule details", () => {
  it("steps round half up and clamp to 1..7", () => {
    expect(stepFor(10)).toBe(3);
    expect(stepFor(4)).toBe(1);
    expect(stepFor(200)).toBe(7);
    expect(stepFor(200, { ...DEFAULT_CONSTANTS, maxStep: 14 })).toBe(14);
  });

  it("never reminds on or before the anchor day, except a same-day deadline", () => {
    expect(scheduleBeforeDue(task(0))).toEqual([ANCHOR]);
    expect(scheduleBeforeDue(task(1))).toEqual(["2026-11-21"]);
  });

  it("has at most one date per day", () => {
    for (const d of [1, 5, 13, 29, 100]) {
      const dates = scheduleBeforeDue(task(d));
      expect(new Set(dates).size).toBe(dates.length);
    }
  });

  it("goes daily while a task is overdue, but not for events or finished items", () => {
    const t = task(3);
    expect(remindsOn(t, "2026-11-30")).toBe(true);
    expect(remindsOn({ ...t, type: "event" }, "2026-11-30")).toBe(false);
    expect(remindsOn({ ...t, status: "done" }, "2026-11-22")).toBe(false);
    expect(remindsOn({ ...t, status: "dropped" }, "2026-11-30")).toBe(false);
    expect(remindsOn({ ...t, constants: { ...DEFAULT_CONSTANTS, overdueDaily: false } }, "2026-11-30")).toBe(false);
  });

  it("skips days before the snooze date and items without a date", () => {
    const t = task(3);
    expect(remindsOn(t, "2026-11-21")).toBe(true);
    expect(remindsOn({ ...t, snoozedUntil: "2026-11-22" }, "2026-11-21")).toBe(false);
    expect(remindsOn({ ...t, snoozedUntil: "2026-11-22" }, "2026-11-22")).toBe(true);
    expect(remindsOn({ ...t, dueOn: null }, "2026-11-21")).toBe(false);
  });

  it("restarts the spacing from a new anchor when the deadline moves", () => {
    // Created 20 Nov due in 20 days; on 1 Dec the deadline moves to 31 Dec (30 days away).
    const moved: ReminderInput = { ...task(20), anchorOn: "2026-12-01", dueOn: "2026-12-31" };
    // 30 days → step round(7.5) = 8, clamped to 7.
    expect(daysLeft(moved)).toEqual([28, 21, 14, 7, 6, 5, 4, 3, 2, 1, 0]);
  });
});

describe("per-item overrides", () => {
  it("custom days (the due day is always included)", () =>
    expect(daysLeft(task(20, { override: { mode: "custom", daysBefore: [10, 3, 3, -1] } }))).toEqual([10, 3, 0]));
  it("daily from N days before", () =>
    expect(daysLeft(task(20, { override: { mode: "daily_from", daysBefore: 4 } }))).toEqual([4, 3, 2, 1, 0]));
  it("off", () => {
    const off = task(20, { override: { mode: "off" } });
    expect(scheduleBeforeDue(off)).toEqual([]);
    expect(remindsOn(off, "2026-12-15")).toBe(false);
  });
});

describe("upcomingReminders", () => {
  it("lists the next dates, then a few overdue days", () => {
    expect(upcomingReminders(task(3), "2026-11-22")).toEqual(["2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25"]);
    expect(upcomingReminders(task(20), "2026-11-20", 3)).toEqual(["2026-11-25", "2026-11-30", "2026-12-05"]);
    expect(upcomingReminders(task(3, { status: "done" }), "2026-11-20")).toEqual([]);
  });
});
