import { describe, expect, it } from "vitest";
import { buildReminderMessages, dueLabel, type DueItem } from "@/lib/reminders/message";

const ist = (iso: string) => new Date(`${iso}+05:30`);
const item = (title: string, at: string, extra: Partial<DueItem> = {}): DueItem => ({
  id: title,
  title,
  type: "task",
  at: ist(at),
  allDay: false,
  dueOn: at.slice(0, 10),
  ...extra,
});
const today = "2026-11-21";

describe("dueLabel", () => {
  it("says how far away, in words", () => {
    expect(dueLabel(item("a", "2026-11-26T17:00:00"), today)).toBe("5 days");
    expect(dueLabel(item("a", "2026-11-22T09:30:00"), today)).toBe("due tomorrow 09:30");
    expect(dueLabel(item("a", "2026-11-21T23:59:00"), today)).toBe("due today 23:59");
    expect(dueLabel(item("a", "2026-11-21T00:00:00", { allDay: true }), today)).toBe("due today");
    expect(dueLabel(item("a", "2026-11-20T10:00:00"), today)).toBe("overdue 1 day");
    expect(dueLabel(item("a", "2026-11-21T14:00:00", { type: "event" }), today)).toBe("starts today 14:00");
    expect(dueLabel(item("a", "2026-11-24T14:00:00", { type: "event" }), today)).toBe("in 3 days");
  });
});

describe("buildReminderMessages", () => {
  const items = [
    item("Hackathon reg", "2026-11-22T12:00:00"),
    item("Lab record", "2026-11-19T17:00:00"),
    item("DBMS assignment", "2026-11-26T23:59:00"),
  ];

  it("combined: one message, overdue first then soonest, opens Today", () => {
    const [m, ...rest] = buildReminderMessages(items, { combined: true, today });
    expect(rest).toEqual([]);
    expect(m).toMatchObject({ title: "Orbit: 3 reminders (1 overdue)", url: "/today", tag: `reminders-${today}` });
    expect(m!.body).toBe("Lab record — overdue 2 days · Hackathon reg — due tomorrow 12:00 · DBMS assignment — 5 days");
    expect(m!.itemId).toBeUndefined();
  });

  it("per item, or a single item even when combined: actions possible", () => {
    const each = buildReminderMessages(items, { combined: false, today });
    expect(each.map((m) => m.title)).toEqual(["Lab record", "Hackathon reg", "DBMS assignment"]);
    expect(each[0]).toMatchObject({ body: "Overdue 2 days", itemId: "Lab record", url: "/today?item=Lab record" });
    expect(buildReminderMessages([items[0]!], { combined: true, today })[0]!.itemId).toBe("Hackathon reg");
    expect(buildReminderMessages([], { combined: true, today })).toEqual([]);
  });
});
