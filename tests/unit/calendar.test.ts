import { describe, expect, it } from "vitest";
import {
  addMonths,
  daysOf,
  groupByDay,
  isLocalDate,
  monthGrid,
  shiftView,
  startOfWeek,
  visibleRange,
  weekDays,
} from "@/lib/calendar";

const ist = (iso: string) => new Date(`${iso}+05:30`);

describe("calendar grids", () => {
  it("weeks start on Monday", () => {
    expect(startOfWeek("2026-11-19")).toBe("2026-11-16"); // Thu → Mon
    expect(startOfWeek("2026-11-22")).toBe("2026-11-16"); // Sun → previous Mon
    expect(weekDays("2026-11-16")).toEqual([
      "2026-11-16",
      "2026-11-17",
      "2026-11-18",
      "2026-11-19",
      "2026-11-20",
      "2026-11-21",
      "2026-11-22",
    ]);
  });

  it("month grid covers whole weeks", () => {
    const grid = monthGrid("2026-11-19");
    expect(grid).toHaveLength(6); // Nov 2026 starts on a Sunday
    expect(grid[0]![0]).toBe("2026-10-26");
    expect(grid.at(-1)![6]).toBe("2026-12-06");
    expect(monthGrid("2027-02-10")).toHaveLength(4); // Feb 2027: Mon 1st … Sun 28th
  });

  it("adds months with clamping and shifts views", () => {
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2026-12-15", 1)).toBe("2027-01-15");
    expect(addMonths("2027-01-15", -1)).toBe("2026-12-15");
    expect(shiftView("month", "2026-11-19", 1)).toBe("2026-12-01");
    expect(shiftView("week", "2026-11-19", -1)).toBe("2026-11-12");
    expect(visibleRange("week", "2026-11-19")).toEqual({ from: "2026-11-16", to: "2026-11-22" });
  });

  it("validates date params", () => {
    expect(isLocalDate("2026-11-19")).toBe(true);
    expect(isLocalDate("2026-02-30")).toBe(false);
    expect(isLocalDate("19-11-2026")).toBe(false);
    expect(isLocalDate(undefined)).toBe(false);
  });
});

describe("daysOf / groupByDay", () => {
  const base = { dueAt: null, startAt: null, endAt: null, allDay: false };

  it("tasks sit on their due date (IST), undated items nowhere", () => {
    expect(daysOf({ ...base, type: "task", dueAt: ist("2026-11-20T23:59") })).toEqual(["2026-11-20"]);
    expect(daysOf({ ...base, type: "task" })).toEqual([]);
  });

  it("events span their days; midnight ends don't spill over", () => {
    expect(
      daysOf({ ...base, type: "event", allDay: true, startAt: ist("2026-11-20T00:00"), endAt: ist("2026-11-22T00:00") }),
    ).toEqual(["2026-11-20", "2026-11-21", "2026-11-22"]);
    expect(
      daysOf({ ...base, type: "event", startAt: ist("2026-11-20T22:00"), endAt: ist("2026-11-21T00:00") }),
    ).toEqual(["2026-11-20"]);
    expect(
      daysOf({ ...base, type: "event", startAt: ist("2026-11-20T22:00"), endAt: ist("2026-11-21T02:00") }),
    ).toEqual(["2026-11-20", "2026-11-21"]);
  });

  it("groups in input order", () => {
    const a = { ...base, type: "task" as const, dueAt: ist("2026-11-20T09:00"), id: "a" };
    const b = { ...base, type: "task" as const, dueAt: ist("2026-11-20T18:00"), id: "b" };
    const map = groupByDay([a, b]);
    expect(map.get("2026-11-20")?.map((i) => i.id)).toEqual(["a", "b"]);
  });
});
