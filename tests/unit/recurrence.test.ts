import { describe, expect, it } from "vitest";
import { parseQuickAdd } from "@/lib/quick-add/parse";
import {
  describeRecurrence,
  firstOccurrence,
  formatRRule,
  isValidRRule,
  occurrencesBetween,
  parseRRule,
} from "@/lib/recurrence";
import { localDateOf, localParts } from "@/lib/time";

describe("parseRRule / formatRRule", () => {
  it("round-trips the supported subset", () => {
    const raw = "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20270430";
    const rule = parseRRule(raw);
    expect(rule).toEqual({ freq: "weekly", interval: 2, byDay: ["MO", "WE"], until: "2027-04-30", count: null });
    expect(formatRRule(rule)).toBe(raw);
  });

  it("sorts weekdays Monday-first and accepts an RRULE: prefix", () => {
    expect(parseRRule("RRULE:FREQ=WEEKLY;BYDAY=FR,MO").byDay).toEqual(["MO", "FR"]);
  });

  it("rejects what it doesn't support", () => {
    expect(isValidRRule("FREQ=YEARLY")).toBe(false);
    expect(isValidRRule("FREQ=DAILY;INTERVAL=0")).toBe(false);
    expect(isValidRRule("FREQ=DAILY;BYDAY=MO")).toBe(false);
    expect(isValidRRule("FREQ=WEEKLY;BYDAY=XX")).toBe(false);
    expect(isValidRRule("FREQ=DAILY;COUNT=5")).toBe(true);
  });
});

describe("occurrencesBetween", () => {
  it("daily with an interval", () => {
    const rule = parseRRule("FREQ=DAILY;INTERVAL=2");
    expect(occurrencesBetween(rule, "2026-11-19", "2026-11-19", "2026-11-26")).toEqual([
      "2026-11-19",
      "2026-11-21",
      "2026-11-23",
      "2026-11-25",
    ]);
  });

  it("weekly on several days, starting mid-week", () => {
    // 19 Nov 2026 is a Thursday.
    const rule = parseRRule("FREQ=WEEKLY;BYDAY=MO,TH");
    expect(occurrencesBetween(rule, "2026-11-19", "2026-11-01", "2026-12-01")).toEqual([
      "2026-11-19",
      "2026-11-23",
      "2026-11-26",
      "2026-11-30",
    ]);
  });

  it("weekly without BYDAY uses the start's weekday; every 2 weeks", () => {
    const rule = parseRRule("FREQ=WEEKLY;INTERVAL=2");
    expect(occurrencesBetween(rule, "2026-11-19", "2026-11-19", "2026-12-31")).toEqual([
      "2026-11-19",
      "2026-12-03",
      "2026-12-17",
      "2026-12-31",
    ]);
  });

  it("monthly skips months without that day", () => {
    const rule = parseRRule("FREQ=MONTHLY");
    expect(occurrencesBetween(rule, "2027-01-31", "2027-01-01", "2027-05-31")).toEqual([
      "2027-01-31",
      "2027-03-31",
      "2027-05-31",
    ]);
  });

  it("COUNT counts from the start, even for a later window", () => {
    const rule = parseRRule("FREQ=DAILY;COUNT=5");
    expect(occurrencesBetween(rule, "2026-11-19", "2026-11-22", "2026-12-31")).toEqual([
      "2026-11-22",
      "2026-11-23",
    ]);
  });

  it("stops at UNTIL (inclusive)", () => {
    const rule = parseRRule("FREQ=WEEKLY;UNTIL=20261203");
    expect(occurrencesBetween(rule, "2026-11-19", "2026-11-19", "2026-12-31")).toEqual([
      "2026-11-19",
      "2026-11-26",
      "2026-12-03",
    ]);
  });

  it("firstOccurrence finds the next listed weekday", () => {
    expect(firstOccurrence(parseRRule("FREQ=WEEKLY;BYDAY=MO"), "2026-11-19")).toBe("2026-11-23");
  });
});

describe("describeRecurrence", () => {
  it("reads naturally", () => {
    expect(describeRecurrence(parseRRule("FREQ=DAILY"))).toBe("Every day");
    expect(describeRecurrence(parseRRule("FREQ=WEEKLY;BYDAY=MO,WE"))).toBe("Every week on Mon, Wed");
    expect(describeRecurrence(parseRRule("FREQ=WEEKLY"), "2026-11-19")).toBe("Every week on Thu");
    expect(describeRecurrence(parseRRule("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"))).toBe("Every weekday");
    expect(describeRecurrence(parseRRule("FREQ=MONTHLY;INTERVAL=2"), "2026-11-15")).toBe(
      "Every 2 months on the 15th",
    );
    expect(describeRecurrence(parseRRule("FREQ=DAILY;UNTIL=20261203"))).toBe("Every day · until 3 Dec");
  });
});

describe("quick add repeats", () => {
  // Thursday 19 Nov 2026, 10:00 IST.
  const now = new Date("2026-11-19T04:30:00Z");
  const parse = (text: string) => parseQuickAdd(text, { now, areaSlugs: ["academics"] });

  it("every monday 2pm → weekly on Monday, first one next Monday at 14:00", () => {
    const p = parse("DBMS lab every monday 2pm #academics");
    expect(p.title).toBe("DBMS lab");
    expect(p.rrule).toBe("FREQ=WEEKLY;INTERVAL=1;BYDAY=MO");
    expect(localParts(p.dueAt!)).toEqual({ date: "2026-11-23", time: "14:00" });
    expect(p.areaSlug).toBe("academics");
  });

  it("every mon and wed 2-4pm → a repeating event", () => {
    const p = parse("Lab every mon and wed 2-4pm");
    expect(p.type).toBe("event");
    expect(p.rrule).toBe("FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE");
    expect(localParts(p.startAt!)).toEqual({ date: "2026-11-23", time: "14:00" });
    expect(localParts(p.endAt!)).toEqual({ date: "2026-11-23", time: "16:00" });
  });

  it("daily without a date starts today, all day", () => {
    const p = parse("Gym daily");
    expect(p.title).toBe("Gym");
    expect(p.rrule).toBe("FREQ=DAILY;INTERVAL=1");
    expect(p.allDay).toBe(true);
    expect(localDateOf(p.dueAt!)).toBe("2026-11-19");
  });

  it("every 2 weeks / every other month / every month", () => {
    expect(parse("Review every 2 weeks").rrule).toBe("FREQ=WEEKLY;INTERVAL=2");
    expect(parse("Rent every other month").rrule).toBe("FREQ=MONTHLY;INTERVAL=2");
    expect(parse("Rent every month").rrule).toBe("FREQ=MONTHLY;INTERVAL=1");
  });

  it("an explicit date wins over the default start", () => {
    const p = parse("Standup weekly from 1 dec 9am");
    expect(p.rrule).toBe("FREQ=WEEKLY;INTERVAL=1");
    expect(localParts(p.dueAt!)).toEqual({ date: "2026-12-01", time: "09:00" });
  });

  it("no repeat words → no rule", () => {
    expect(parse("Submit report friday").rrule).toBeNull();
  });
});
