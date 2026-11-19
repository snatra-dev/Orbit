import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { schema } from "@/server/db";
import { NotFoundError, ValidationError } from "@/server/errors";
import type { ServiceContext } from "@/server/services/context";
import {
  createItem,
  deleteItem,
  getDashboard,
  getItem,
  listItems,
  pinHorizon,
  quickAdd,
  restoreItem,
  setStatus,
  updateItem,
} from "@/server/services/items";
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

describe("createItem", () => {
  it("stores a task with tags and subtasks and records the source", async () => {
    const item = await createItem(
      {
        type: "task",
        title: "  DBMS assignment ",
        dueAt: ist("2026-11-20T23:59"),
        tags: ["dbms", "sem5"],
        subtasks: ["ER diagram", "SQL queries"],
      },
      { ...ctx, source: "claude" },
    );
    expect(item.title).toBe("DBMS assignment");
    expect(item.source).toBe("claude");
    expect(item.tags).toEqual(["dbms", "sem5"]);
    expect(item.subtasks).toEqual({ total: 2, done: 0 });
    expect(item.reminderAnchorOn).toBe("2026-11-19");
    expect(item.horizon).toBe("week");
  });

  it("drops start/end from tasks and the deadline from events", async () => {
    const task = await createItem(
      { type: "task", title: "T", dueAt: now, startAt: now, endAt: now },
      ctx,
    );
    expect([task.startAt, task.endAt]).toEqual([null, null]);
    const event = await createItem(
      { type: "event", title: "E", startAt: now, dueAt: now },
      ctx,
    );
    expect(event.dueAt).toBeNull();
  });

  it("rejects bad input with a readable message", async () => {
    await expect(createItem({ type: "task", title: "  " }, ctx)).rejects.toThrow(ValidationError);
    await expect(createItem({ type: "event", title: "No start" }, ctx)).rejects.toThrow(
      /needs a start/,
    );
    await expect(
      createItem({ type: "task", title: "x", areaId: "00000000-0000-4000-8000-000000000000" }, ctx),
    ).rejects.toThrow(/area/);
  });
});

describe("updateItem / setStatus / pinHorizon", () => {
  it("resets the reminder anchor only when the deadline changes", async () => {
    const item = await createItem({ type: "task", title: "Report", dueAt: ist("2026-12-10T17:00") }, ctx);
    const later = { now: new Date("2026-11-25T04:30:00Z"), source: "manual" as const };

    const renamed = await updateItem({ id: item.id, title: "Final report" }, later);
    expect(renamed.reminderAnchorOn).toBe("2026-11-19");

    const moved = await updateItem({ id: item.id, dueAt: ist("2026-12-20T17:00") }, later);
    expect(moved.reminderAnchorOn).toBe("2026-11-25");
  });

  it("sets and clears completedAt with the status", async () => {
    const item = await createItem({ type: "task", title: "Quiz prep" }, ctx);
    const done = await setStatus({ id: item.id, status: "done" }, ctx);
    expect(done.completedAt?.toISOString()).toBe(now.toISOString());
    const reopened = await setStatus({ id: item.id, status: "todo" }, ctx);
    expect(reopened.completedAt).toBeNull();
  });

  it("replaces tags when given and keeps them otherwise", async () => {
    const item = await createItem({ type: "task", title: "x", tags: ["a", "b"] }, ctx);
    expect((await updateItem({ id: item.id, notes: "hi" }, ctx)).tags).toEqual(["a", "b"]);
    expect((await updateItem({ id: item.id, tags: ["c"] }, ctx)).tags).toEqual(["c"]);
  });

  it("lets a pin override the computed horizon", async () => {
    const item = await createItem({ type: "task", title: "x", dueAt: ist("2027-03-01T10:00") }, ctx);
    expect(item.horizon).toBe("long");
    expect((await pinHorizon({ id: item.id, horizon: "week" }, ctx)).horizon).toBe("week");
    expect((await pinHorizon({ id: item.id, horizon: null }, ctx)).horizon).toBe("long");
  });
});

describe("deleteItem / restoreItem", () => {
  it("soft-deletes and restores", async () => {
    const item = await createItem({ type: "task", title: "Oops" }, ctx);
    await deleteItem(item.id, ctx);
    await expect(getItem(item.id, ctx)).rejects.toThrow(NotFoundError);
    expect(await listItems({}, ctx)).toHaveLength(0);
    expect((await restoreItem(item.id, ctx)).title).toBe("Oops");
    await expect(restoreItem(item.id, ctx)).rejects.toThrow(NotFoundError);
  });
});

describe("listItems", () => {
  it("filters by status, area and search text, soonest first", async () => {
    await quickAdd("Later thing in 3 weeks #academics", ctx);
    await quickAdd("Soon thing tomorrow #clubs", ctx);
    await quickAdd("Undated academics note #academics", ctx);
    const done = await quickAdd("Finished 100% task", ctx);
    await setStatus({ id: done.id, status: "done" }, ctx);

    expect((await listItems({}, ctx)).map((i) => i.title)).toEqual([
      "Soon thing",
      "Later thing",
      "Undated academics note",
    ]);
    expect((await listItems({ areaSlug: "academics" }, ctx)).map((i) => i.title)).toEqual([
      "Later thing",
      "Undated academics note",
    ]);
    expect((await listItems({ status: "done" }, ctx)).map((i) => i.title)).toEqual([
      "Finished 100% task",
    ]);
    expect(await listItems({ status: "all", query: "100%" }, ctx)).toHaveLength(1);
    expect(await listItems({ status: "all", query: "%" }, ctx)).toHaveLength(1);
  });
});

describe("quickAdd", () => {
  it("creates the brief's example with area and priority", async () => {
    const item = await quickAdd("DBMS assignment due fri 11:59pm #academics p1", ctx);
    expect(item).toMatchObject({ title: "DBMS assignment", priority: 1, type: "task" });
    expect(item.area?.slug).toBe("academics");
    expect(item.dueAt?.toISOString()).toBe("2026-11-20T18:29:00.000Z");
  });

  it("needs a title", async () => {
    await expect(quickAdd("tomorrow #academics", ctx)).rejects.toThrow(/title/);
  });
});

describe("getDashboard", () => {
  it("splits open items into overdue, today and this week", async () => {
    await createItem({ type: "task", title: "Late", dueAt: ist("2026-11-18T17:00") }, ctx);
    await createItem({ type: "task", title: "Due 9am", dueAt: ist("2026-11-19T09:00") }, ctx);
    await createItem({ type: "task", title: "Due tonight", dueAt: ist("2026-11-19T23:00") }, ctx);
    await createItem({ type: "event", title: "Talk", startAt: ist("2026-11-19T18:00") }, ctx);
    await createItem({ type: "task", title: "Saturday", dueAt: ist("2026-11-21T12:00") }, ctx);
    await createItem({ type: "task", title: "Next month", dueAt: ist("2026-12-30T12:00") }, ctx);
    const done = await createItem({ type: "task", title: "Done", dueAt: ist("2026-11-19T08:00") }, ctx);
    await setStatus({ id: done.id, status: "done" }, ctx);

    const d = await getDashboard(ctx);
    expect(d.overdue.map((i) => i.title)).toEqual(["Late", "Due 9am"]);
    expect(d.today.map((i) => i.title)).toEqual(["Talk", "Due tonight"]);
    expect(d.week.map((i) => i.title)).toEqual(["Saturday"]);
    expect(d.countdowns.map((i) => i.title)).toEqual(["Saturday", "Next month"]);
    expect(d.doneToday).toBe(1);
  });
});

describe("listItemsInRange", () => {
  it("returns items dated in the range (any status) plus events running into it", async () => {
    const { listItemsInRange } = await import("@/server/services/items");
    await createItem({ type: "task", title: "In", dueAt: ist("2026-11-20T23:59") }, ctx);
    const done = await createItem({ type: "task", title: "Done in", dueAt: ist("2026-11-22T10:00") }, ctx);
    await setStatus({ id: done.id, status: "done" }, ctx);
    await createItem({ type: "task", title: "After", dueAt: ist("2026-11-23T00:00") }, ctx);
    await createItem({ type: "task", title: "Undated" }, ctx);
    await createItem(
      { type: "event", title: "Fest", allDay: true, startAt: ist("2026-11-14T00:00"), endAt: ist("2026-11-16T00:00") },
      ctx,
    );
    const found = await listItemsInRange({ from: "2026-11-16", to: "2026-11-22" }, ctx);
    expect(found.map((i) => i.title).sort()).toEqual(["Done in", "Fest", "In"]);
  });
});

describe("snoozeItem", () => {
  it("snoozes until tomorrow by default, clears with null, refuses finished items", async () => {
    const { snoozeItem } = await import("@/server/services/items");
    const item = await createItem({ type: "task", title: "Snooze me", dueAt: ist("2026-11-25T10:00") }, ctx);
    expect((await snoozeItem({ id: item.id }, ctx)).snoozedUntil).toBe("2026-11-20");
    expect((await snoozeItem({ id: item.id, until: "2026-11-23" }, ctx)).snoozedUntil).toBe("2026-11-23");
    expect((await snoozeItem({ id: item.id, until: null }, ctx)).snoozedUntil).toBeNull();
    expect((await snoozeItem({ id: item.id, until: "2026-11-19" }, ctx)).snoozedUntil).toBeNull();
    await setStatus({ id: item.id, status: "done" }, ctx);
    await expect(snoozeItem({ id: item.id }, ctx)).rejects.toThrow(ValidationError);
  });
});
