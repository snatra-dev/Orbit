import { describe, expect, it } from "vitest";
import { dateLabel } from "@/lib/format";
import { effectiveHorizon, horizonFor } from "@/lib/horizon";
import { daysBetween, localDateOf, startOfLocalDate } from "@/lib/time";

// Thursday 19 Nov 2026, 22:00 IST (16:30 UTC) — late evening, to catch UTC/IST day slips.
const now = new Date("2026-11-19T16:30:00Z");
const ist = (iso: string) => new Date(`${iso}+05:30`);

describe("time helpers", () => {
  it("uses the IST calendar day, not UTC", () => {
    expect(localDateOf(new Date("2026-11-19T19:00:00Z"))).toBe("2026-11-20"); // 00:30 IST
    expect(startOfLocalDate("2026-11-20").toISOString()).toBe("2026-11-19T18:30:00.000Z");
    expect(daysBetween("2026-11-19", "2026-12-01")).toBe(12);
  });
});

describe("horizonFor", () => {
  it.each([
    ["2026-11-10T09:00", "today"], // overdue
    ["2026-11-19T23:59", "today"],
    ["2026-11-20T00:30", "week"], // tomorrow, even though only 2.5 hours away
    ["2026-11-26T12:00", "week"], // 7 days
    ["2026-11-27T12:00", "month"], // 8 days
    ["2026-12-20T12:00", "month"], // 31 days
    ["2026-12-21T12:00", "long"], // 32 days
  ])("%s → %s", (when, expected) => {
    expect(horizonFor(ist(when), now)).toBe(expected);
  });

  it("is null without a date", () => {
    expect(horizonFor(null, now)).toBeNull();
  });
});

describe("effectiveHorizon", () => {
  const base = { type: "task" as const, dueAt: ist("2026-12-30T12:00"), startAt: null };

  it("lets a pin override the computed horizon", () => {
    expect(effectiveHorizon({ ...base, horizonPin: null }, now)).toBe("long");
    expect(effectiveHorizon({ ...base, horizonPin: "week" }, now)).toBe("week");
  });

  it("uses an event's start date", () => {
    const event = { type: "event" as const, dueAt: null, startAt: ist("2026-11-21T17:00") };
    expect(effectiveHorizon({ ...event, horizonPin: null }, now)).toBe("week");
  });
});

describe("dateLabel", () => {
  const task = (dueAt: Date, extra: Partial<Parameters<typeof dateLabel>[0]> = {}) =>
    dateLabel({ type: "task", dueAt, startAt: null, allDay: false, status: "todo", ...extra }, now);

  it("flags overdue tasks with how late they are", () => {
    expect(task(ist("2026-11-17T09:00"))).toEqual({ text: "Overdue · 2d", tone: "overdue" });
    expect(task(ist("2026-11-19T21:00"))).toEqual({ text: "Overdue 21:00", tone: "overdue" });
  });

  it("doesn't call an all-day task due today overdue", () => {
    expect(task(startOfLocalDate("2026-11-19"), { allDay: true })).toEqual({
      text: "Today",
      tone: "soon",
    });
  });

  it("doesn't flag finished tasks", () => {
    expect(task(ist("2026-11-17T09:00"), { status: "done" })?.tone).toBe("normal");
  });

  it("uses friendly words for the near future", () => {
    expect(task(ist("2026-11-20T11:59"))?.text).toBe("Tomorrow 11:59");
    expect(task(ist("2026-11-23T17:00"))?.text).toBe("Mon 17:00");
    expect(task(ist("2026-12-01T17:00"))?.text).toBe("in 12 days");
    expect(task(ist("2027-02-14T17:00"))?.text).toBe("14 Feb 2027");
  });
});
