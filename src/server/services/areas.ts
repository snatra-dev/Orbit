import "server-only";
import { and, asc, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type { z } from "zod";
import { createAreaSchema, slugify, updateAreaSchema, type CreateAreaInput, type UpdateAreaInput } from "@/lib/areas";
import { db, schema } from "../db";
import { NotFoundError, ValidationError } from "../errors";
import type { ServiceContext } from "./context";

const { areas } = schema;

export type Area = typeof areas.$inferSelect;

function parse<T extends z.ZodType>(s: T, input: unknown): z.output<T> {
  const r = s.safeParse(input);
  if (!r.success) throw new ValidationError(r.error.issues[0]?.message ?? "Invalid input");
  return r.data;
}

/** Active (non-archived) areas in display order. */
export async function listAreas(): Promise<Area[]> {
  return db().select().from(areas).where(isNull(areas.archivedAt)).orderBy(asc(areas.sortOrder));
}

export async function listArchivedAreas(): Promise<Area[]> {
  return db().select().from(areas).where(isNotNull(areas.archivedAt)).orderBy(asc(areas.name));
}

/** Slugs are the quick-add #tags, so they must stay unique (archived areas included). */
async function assertSlugFree(slug: string, exceptId?: string) {
  const [taken] = await db()
    .select({ id: areas.id, name: areas.name })
    .from(areas)
    .where(exceptId ? and(eq(areas.slug, slug), ne(areas.id, exceptId)) : eq(areas.slug, slug));
  if (taken) throw new ValidationError(`#${slug} is already used by “${taken.name}”`);
}

export async function createArea(input: CreateAreaInput, _ctx: ServiceContext): Promise<Area> {
  const data = parse(createAreaSchema, input);
  const slug = data.slug ?? slugify(data.name);
  if (!slug) throw new ValidationError("Give the area a name with at least one letter or number");
  await assertSlugFree(slug);
  const [{ next } = { next: 0 }] = await db()
    .select({ next: sql<number>`coalesce(max(${areas.sortOrder}) + 1, 0)::int` })
    .from(areas);
  const [row] = await db()
    .insert(areas)
    .values({ name: data.name, slug, color: data.color, icon: data.icon, sortOrder: next })
    .returning();
  return row!;
}

export async function updateArea(input: UpdateAreaInput, ctx: ServiceContext): Promise<Area> {
  const { id, ...patch } = parse(updateAreaSchema, input);
  if (patch.slug) await assertSlugFree(patch.slug, id);
  const [row] = await db()
    .update(areas)
    .set({ ...patch, updatedAt: ctx.now })
    .where(eq(areas.id, id))
    .returning();
  if (!row) throw new NotFoundError("That area doesn't exist");
  return row;
}

/** Swaps an area with its neighbour in the active list. */
export async function moveArea(input: { id: string; direction: "up" | "down" }, _ctx: ServiceContext) {
  const list = await listAreas();
  const index = list.findIndex((a) => a.id === input.id);
  if (index === -1) throw new NotFoundError("That area doesn't exist");
  const other = input.direction === "up" ? index - 1 : index + 1;
  if (other < 0 || other >= list.length) return listAreas();
  const ids = list.map((a) => a.id);
  [ids[index], ids[other]] = [ids[other]!, ids[index]!];
  await db().transaction(async (tx) => {
    for (const [i, id] of ids.entries()) await tx.update(areas).set({ sortOrder: i }).where(eq(areas.id, id));
  });
  return listAreas();
}

/**
 * Hides an area from pickers, the sidebar and quick add. Its items keep it (and show its
 * name), so nothing is lost; restoreArea brings it back.
 */
export async function archiveArea(id: string, ctx: ServiceContext): Promise<Area> {
  const [row] = await db()
    .update(areas)
    .set({ archivedAt: ctx.now })
    .where(and(eq(areas.id, id), isNull(areas.archivedAt)))
    .returning();
  if (!row) throw new NotFoundError("That area doesn't exist (or is already archived)");
  return row;
}

export async function restoreArea(id: string, _ctx: ServiceContext): Promise<Area> {
  const [{ next } = { next: 0 }] = await db()
    .select({ next: sql<number>`coalesce(max(${areas.sortOrder}) + 1, 0)::int` })
    .from(areas)
    .where(isNull(areas.archivedAt));
  const [row] = await db()
    .update(areas)
    .set({ archivedAt: null, sortOrder: next })
    .where(and(eq(areas.id, id), isNotNull(areas.archivedAt)))
    .returning();
  if (!row) throw new NotFoundError("Nothing to restore");
  return row;
}
