import { describe, expect, it } from "vitest";
import { itemPatchFromEvent, titleFromSummary, toExternalEvent } from "@/lib/gcal/incoming";

const ist = (iso: string) => new Date(`${iso}+05:30`);

describe("titleFromSummary", () => {
  it("strips the prefixes Orbit adds", () => {
    expect(titleFromSummary("✓ Due: Essay", "task")).toBe("Essay");
    expect(titleFromSummary("Due: Essay", "task")).toBe("Essay");
    expect(titleFromSummary("Due: Essay", "event")).toBe("Due: Essay");
    expect(titleFromSummary("  ", "task")).toBeNull();
    expect(titleFromSummary(undefined, "event")).toBeNull();
  });
});

describe("itemPatchFromEvent", () => {
  it("reads a timed task's deadline from the block start", () => {
    expect(
      itemPatchFromEvent(
        { id: "e", summary: "Due: Lab", start: { dateTime: "2026-11-27T23:59:00+05:30" }, end: { dateTime: "2026-11-28T00:29:00+05:30" } },
        "task",
      ),
    ).toEqual({ title: "Lab", dueAt: ist("2026-11-27T23:59:00"), allDay: false });
  });

  it("turns all-day dates into midnight IST with an inclusive end", () => {
    expect(itemPatchFromEvent({ id: "e", start: { date: "2026-12-04" }, end: { date: "2026-12-07" } }, "event")).toEqual({
      title: undefined,
      startAt: ist("2026-12-04T00:00:00"),
      endAt: ist("2026-12-06T00:00:00"),
      allDay: true,
    });
    expect(itemPatchFromEvent({ id: "e", start: { date: "2026-12-04" }, end: { date: "2026-12-05" } }, "event")?.endAt).toBeNull();
  });

  it("returns null for events without readable times", () => {
    expect(itemPatchFromEvent({ id: "e" }, "task")).toBeNull();
    expect(itemPatchFromEvent({ id: "e", start: { dateTime: "nonsense" } }, "task")).toBeNull();
  });
});

describe("toExternalEvent", () => {
  it("maps other people's events and skips Orbit's own and cancelled ones", () => {
    const e = toExternalEvent(
      { id: "1", summary: "Dentist", htmlLink: "https://calendar.google.com/x", start: { dateTime: "2026-11-20T10:00:00+05:30" } },
      "Me",
    );
    expect(e).toMatchObject({ id: "Me:1", title: "Dentist", calendar: "Me", allDay: false, endAt: null, link: "https://calendar.google.com/x" });
    expect(toExternalEvent({ id: "2", start: { date: "2026-11-20" } }, "Me")?.title).toBe("(busy)");
    expect(toExternalEvent({ id: "3", status: "cancelled", start: { date: "2026-11-20" } }, "Me")).toBeNull();
    expect(
      toExternalEvent({ id: "4", start: { date: "2026-11-20" }, extendedProperties: { private: { orbitItemId: "x" } } }, "Me"),
    ).toBeNull();
  });
});
