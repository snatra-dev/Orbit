import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { slugify } from "@/lib/areas";
import { ValidationError } from "@/server/errors";
import {
  archiveArea,
  createArea,
  listArchivedAreas,
  listAreas,
  moveArea,
  restoreArea,
  updateArea,
} from "@/server/services/areas";
import type { ServiceContext } from "@/server/services/context";
import { quickAdd } from "@/server/services/items";
import { createTestDb } from "../helpers/db";

const ctx: ServiceContext = { now: new Date("2026-11-19T04:30:00Z"), source: "manual" };
let testDb: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => {
  testDb = await createTestDb();
}, 60_000);
afterAll(async () => testDb.close());

describe("slugify", () => {
  it("makes quick-add tags from names", () => {
    expect(slugify("Clubs & Depts")).toBe("clubs-depts");
    expect(slugify("  Café Research!! ")).toBe("cafe-research");
    expect(slugify("!!!")).toBe("");
  });
});

describe("areas service", () => {
  it("creates at the end with a slug from the name, and rejects duplicates", async () => {
    const research = await createArea({ name: "Research", color: "green", icon: "flask-conical" }, ctx);
    expect(research.slug).toBe("research");
    const list = await listAreas();
    expect(list.at(-1)!.id).toBe(research.id);
    await expect(createArea({ name: "research" }, ctx)).rejects.toThrow("already used");
    await expect(createArea({ name: "X", color: "neon" as "blue" }, ctx)).rejects.toThrow(ValidationError);
  });

  it("renames, changes the #tag (unique) and the new tag works in quick add", async () => {
    const [first] = await listAreas();
    await updateArea({ id: first!.id, name: "Academics (sem 5)", slug: "acad" }, ctx);
    const [renamed] = await listAreas();
    expect(renamed).toMatchObject({ name: "Academics (sem 5)", slug: "acad" });
    await expect(updateArea({ id: first!.id, slug: "clubs" }, ctx)).rejects.toThrow("already used");
    const item = await quickAdd("Quiz fri #acad", ctx);
    expect(item.area?.id).toBe(first!.id);
  });

  it("reorders and archives/restores", async () => {
    const before = await listAreas();
    const after = await moveArea({ id: before[1]!.id, direction: "up" }, ctx);
    expect(after.map((a) => a.id).slice(0, 2)).toEqual([before[1]!.id, before[0]!.id]);

    await archiveArea(before[2]!.id, ctx);
    expect((await listAreas()).some((a) => a.id === before[2]!.id)).toBe(false);
    expect((await listArchivedAreas()).map((a) => a.id)).toContain(before[2]!.id);
    await restoreArea(before[2]!.id, ctx);
    expect((await listAreas()).at(-1)!.id).toBe(before[2]!.id);
  });
});
