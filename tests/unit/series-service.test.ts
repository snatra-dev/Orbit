import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { localParts } from "@/lib/time";
import { schema } from "@/server/db";
import { ValidationError } from "@/server/errors";
import type { ServiceContext } from "@/server/services/context";
import { createItem, deleteItem, getDashboard, listItems, quickAdd } from "@/server/services/items";
import {
  applyToFutureOccurrences,
  makeRecurring,
  materialiseAllSeries,
  materialiseSeries,
  saveItem,
  stopRepeating,
} from "@/server/services/series";
import { addSubtask, deleteSubtask, moveSubtask, updateSubtask } from "@/server/services/subtasks";
import { createTestDb } from "../helpers/db";

// Thursday 19 Nov 2026, 10:00 IST.
const now = new Date("2026-11-19T04:30:00Z");
const ctx: ServiceContext = { now, source: "manual" };
const ist = (iso: string) => new Date(`${iso}+05:30`);

let testDb: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => {
  testDb = await createTestDb();
}, 60_000);
afterAll(async () => testDb.close());
beforeEach(async () => {
  await testDb.db.delete(schema.items);
  await testDb.db.delete(schema.tags);
});

const occurrencesOf = (seriesId: string) =>
  testDb.db
    .select()
    .from(schema.items)
    .where(and(eq(schema.items.seriesId, seriesId), isNull(schema.items.deletedAt)))
    .orderBy(schema.items.occurrenceOn);

describe("repeating items", () => {
  it("creating with a rule materialises 8 weeks of occurrences and hides the template", async () => {
    const first = await createItem(
      {
        type: "event",
        title: "DBMS lab",
        startAt: ist("2026-11-23T14:00"),
        endAt: ist("2026-11-23T16:00"),
        rrule: "FREQ=WEEKLY;BYDAY=MO",
        tags: ["lab"],
        subtasks: ["Bring record"],
      },
      ctx,
    );
    expect(first.occurrenceOn).toBe("2026-11-23");
    expect(first.repeat).toBe("FREQ=WEEKLY;BYDAY=MO");
    expect(first.tags).toEqual(["lab"]);
    expect(first.checklist.map((c) => c.title)).toEqual(["Bring record"]);

    const all = await occurrencesOf(first.seriesId!);
    // Mondays from 23 Nov up to 14 Jan (today + 56 days).
    expect(all.map((o) => o.occurrenceOn)).toEqual([
      "2026-11-23",
      "2026-11-30",
      "2026-12-07",
      "2026-12-14",
      "2026-12-21",
      "2026-12-28",
      "2027-01-04",
      "2027-01-11",
    ]);
    const last = all.at(-1)!;
    expect(localParts(last.startAt!)).toEqual({ date: "2027-01-11", time: "14:00" });
    expect(localParts(last.endAt!)).toEqual({ date: "2027-01-11", time: "16:00" });

    const listed = await listItems({ status: "all" }, ctx);
    expect(listed).toHaveLength(8);
    expect(listed.every((i) => i.rrule === null)).toBe(true);
  });

  it("materialising again is idempotent and never brings back a deleted occurrence", async () => {
    const first = await createItem(
      { type: "task", title: "Gym", dueAt: ist("2026-11-19T00:00"), allDay: true, rrule: "FREQ=DAILY;COUNT=5" },
      ctx,
    );
    await deleteItem(first.id, ctx);
    await materialiseSeries(first.seriesId!, ctx);
    expect(await materialiseAllSeries({ now: new Date(now.getTime() + 86_400_000) })).toBe(1);
    const all = await occurrencesOf(first.seriesId!);
    expect(all.map((o) => o.occurrenceOn)).toEqual(["2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23"]);
  });

  it("rejects a rule with no dates left, and repeats without a date", async () => {
    await expect(
      createItem({ type: "task", title: "Old", dueAt: ist("2026-01-01T00:00"), rrule: "FREQ=DAILY;UNTIL=20260105" }, ctx),
    ).rejects.toThrow(ValidationError);
    await expect(createItem({ type: "task", title: "No date", rrule: "FREQ=DAILY" }, ctx)).rejects.toThrow(
      ValidationError,
    );
  });

  it("quick add creates a series", async () => {
    const first = await quickAdd("Lab every mon 2-4pm #academics", ctx);
    expect(first.type).toBe("event");
    expect(first.area?.slug).toBe("academics");
    expect((await occurrencesOf(first.seriesId!)).length).toBe(8);
  });

  it("countdowns skip repeating items", async () => {
    await createItem({ type: "task", title: "Weekly quiz", dueAt: ist("2026-11-20T09:00"), rrule: "FREQ=WEEKLY" }, ctx);
    await createItem({ type: "task", title: "Midsem", dueAt: ist("2026-12-01T09:00") }, ctx);
    const dash = await getDashboard(ctx);
    expect(dash.countdowns.map((i) => i.title)).toEqual(["Midsem"]);
  });

  it("makeRecurring turns an existing item into the first occurrence", async () => {
    const item = await createItem({ type: "task", title: "Report", dueAt: ist("2026-11-20T17:00") }, ctx);
    const made = await makeRecurring({ id: item.id, rrule: "FREQ=WEEKLY;INTERVAL=2" }, ctx);
    expect(made.id).toBe(item.id);
    expect(made.occurrenceOn).toBe("2026-11-20");
    expect((await occurrencesOf(made.seriesId!)).map((o) => o.occurrenceOn)).toEqual([
      "2026-11-20",
      "2026-12-04",
      "2026-12-18",
      "2027-01-01",
    ]);
    await expect(makeRecurring({ id: item.id, rrule: "FREQ=DAILY" }, ctx)).rejects.toThrow("already repeats");
  });

  it("saveItem with a rule starts a series", async () => {
    const item = await createItem({ type: "task", title: "Water plants", dueAt: ist("2026-11-19T00:00"), allDay: true }, ctx);
    const saved = await saveItem({ id: item.id, rrule: "FREQ=DAILY;COUNT=3" }, ctx);
    expect(saved.repeat).toBe("FREQ=DAILY;COUNT=3");
    expect((await occurrencesOf(saved.seriesId!)).length).toBe(3);
  });

  it("apply to later ones copies title and time, keeping each date", async () => {
    const first = await createItem(
      { type: "task", title: "Quiz", dueAt: ist("2026-11-23T09:00"), rrule: "FREQ=WEEKLY" },
      ctx,
    );
    const all = await occurrencesOf(first.seriesId!);
    const second = all[1]!;
    await saveItem(
      { id: second.id, title: "Quiz (moved)", dueAt: ist("2026-11-30T11:30"), applyToSeries: true },
      ctx,
    );
    const after = await occurrencesOf(first.seriesId!);
    expect(after[0]!.title).toBe("Quiz");
    expect(after.slice(1).every((o) => o.title === "Quiz (moved)")).toBe(true);
    expect(localParts(after[3]!.dueAt!)).toEqual({ date: "2026-12-14", time: "11:30" });
    expect(await applyToFutureOccurrences(after.at(-1)!.id, ctx)).toBe(0);
  });

  it("stopRepeating removes later open occurrences and ends the series", async () => {
    const first = await createItem({ type: "task", title: "Standup", dueAt: ist("2026-11-19T09:00"), rrule: "FREQ=DAILY;COUNT=6" }, ctx);
    const all = await occurrencesOf(first.seriesId!);
    await saveItem({ id: all[4]!.id, status: "done" }, ctx);
    const { removed } = await stopRepeating(all[1]!.id, ctx);
    expect(removed).toBe(3);
    const left = await occurrencesOf(first.seriesId!);
    expect(left.map((o) => o.occurrenceOn)).toEqual(["2026-11-19", "2026-11-20", "2026-11-23"]);
    expect(await materialiseAllSeries(ctx)).toBe(0);
    await expect(stopRepeating(left[0]!.id, ctx)).rejects.toThrow();
  });
});

describe("subtasks", () => {
  it("add, tick, rename, reorder and delete", async () => {
    const item = await createItem({ type: "task", title: "Project" }, ctx);
    await addSubtask({ itemId: item.id, title: "Outline" }, ctx);
    await addSubtask({ itemId: item.id, title: "Draft" }, ctx);
    let list = await addSubtask({ itemId: item.id, title: "Submit" }, ctx);
    expect(list.map((s) => s.title)).toEqual(["Outline", "Draft", "Submit"]);

    list = await updateSubtask({ id: list[0]!.id, done: true, title: "Outline v2" }, ctx);
    expect(list[0]).toMatchObject({ title: "Outline v2", done: true });

    list = await moveSubtask({ id: list[2]!.id, direction: "up" }, ctx);
    expect(list.map((s) => s.title)).toEqual(["Outline v2", "Submit", "Draft"]);
    list = await moveSubtask({ id: list[0]!.id, direction: "up" }, ctx);
    expect(list.map((s) => s.title)).toEqual(["Outline v2", "Submit", "Draft"]);

    list = await deleteSubtask(list[1]!.id, ctx);
    expect(list.map((s) => s.title)).toEqual(["Outline v2", "Draft"]);

    const [view] = await listItems({}, ctx);
    expect(view!.subtasks).toEqual({ total: 2, done: 1 });
  });

  it("validates titles and refuses steps on deleted items", async () => {
    const item = await createItem({ type: "task", title: "X" }, ctx);
    await expect(addSubtask({ itemId: item.id, title: "  " }, ctx)).rejects.toThrow(ValidationError);
    await deleteItem(item.id, ctx);
    await expect(addSubtask({ itemId: item.id, title: "A" }, ctx)).rejects.toThrow("doesn't exist");
  });
});

describe("links", () => {
  it("saves http(s) links and rejects others", async () => {
    const item = await createItem({ type: "task", title: "Read" }, ctx);
    const saved = await saveItem({ id: item.id, links: [{ url: "https://example.com/a", label: "Paper" }] }, ctx);
    expect(saved.links).toEqual([{ url: "https://example.com/a", label: "Paper" }]);
    await expect(saveItem({ id: item.id, links: [{ url: "javascript:alert(1)" }] }, ctx)).rejects.toThrow(
      ValidationError,
    );
  });
});
