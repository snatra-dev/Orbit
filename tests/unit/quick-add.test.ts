import { describe, expect, it } from "vitest";
import { parseQuickAdd } from "@/lib/quick-add/parse";

// Thursday 19 Nov 2026, 10:00 IST.
const now = new Date("2026-11-19T04:30:00Z");
const areaSlugs = ["academics", "clubs", "internships", "hackathons", "admin"];
const parse = (text: string) => parseQuickAdd(text, { now, areaSlugs });

describe("parseQuickAdd", () => {
  it("parses the brief's example", () => {
    const r = parse("DBMS assignment due fri 11:59pm #academics p1");
    expect(r.title).toBe("DBMS assignment");
    expect(r.type).toBe("task");
    expect(r.areaSlug).toBe("academics");
    expect(r.priority).toBe(1);
    expect(r.allDay).toBe(false);
    // Friday 20 Nov 23:59 IST = 18:29 UTC.
    expect(r.dueAt?.toISOString()).toBe("2026-11-20T18:29:00.000Z");
    expect(r.dateText).toBe("fri 11:59pm");
  });

  it("makes a date without a time all-day, stored as midnight IST", () => {
    const r = parse("Pay hostel fees by tomorrow");
    expect(r.title).toBe("Pay hostel fees");
    expect(r.allDay).toBe(true);
    expect(r.dueAt?.toISOString()).toBe("2026-11-19T18:30:00.000Z"); // 20 Nov 00:00 IST
  });

  it("reads numeric dates day-first", () => {
    const r = parse("Midsem 12/12");
    expect(r.allDay).toBe(true);
    expect(r.dueAt?.toISOString()).toBe("2026-12-11T18:30:00.000Z"); // 12 Dec 00:00 IST
  });

  it("only moves forward in time", () => {
    // "monday" on a Thursday is the coming Monday, not the past one.
    const r = parse("Lab record monday");
    expect(r.dueAt?.toISOString()).toBe("2026-11-22T18:30:00.000Z"); // 23 Nov 00:00 IST
  });

  it("turns a time range into an event", () => {
    const r = parse("Robotics club meet sat 5-7pm #clubs");
    expect(r.type).toBe("event");
    expect(r.title).toBe("Robotics club meet");
    expect(r.dueAt).toBeNull();
    expect(r.startAt?.toISOString()).toBe("2026-11-21T11:30:00.000Z"); // 17:00 IST
    expect(r.endAt?.toISOString()).toBe("2026-11-21T13:30:00.000Z"); // 19:00 IST
  });

  it("treats unknown #words as tags and keeps only the first area", () => {
    const r = parse("Read paper #academics #ml #Clubs #ml");
    expect(r.areaSlug).toBe("academics");
    expect(r.tags).toEqual(["ml", "clubs"]);
    expect(r.title).toBe("Read paper");
  });

  it("accepts !2 as a priority and leaves text without a date alone", () => {
    const r = parse("Update resume !2");
    expect(r.priority).toBe(2);
    expect(r.dueAt).toBeNull();
    expect(r.dateText).toBeNull();
    expect(r.title).toBe("Update resume");
  });

  it("doesn't treat p4 or words like 'top1' as a priority", () => {
    expect(parse("Solve p4 problems").priority).toBeNull();
    expect(parse("Get top1 rank").priority).toBeNull();
  });

  it("returns an empty title when there are only tokens", () => {
    expect(parse("#academics p1 tomorrow").title).toBe("");
  });
});
