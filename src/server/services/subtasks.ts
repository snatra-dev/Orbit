import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db";
import { NotFoundError, ValidationError } from "../errors";
import type { ServiceContext } from "./context";
import type { SubtaskView } from "./items";

const { items, subtasks } = schema;

const title = z.string().trim().min(1, "Give the step a title").max(300, "Keep it under 300 characters");
const addSchema = z.object({ itemId: z.uuid(), title });
const updateSchema = z.object({ id: z.uuid(), title: title.optional(), done: z.boolean().optional() });
const moveSchema = z.object({ id: z.uuid(), direction: z.enum(["up", "down"]) });

function parse<T extends z.ZodType>(s: T, input: unknown): z.output<T> {
  const r = s.safeParse(input);
  if (!r.success) throw new ValidationError(r.error.issues[0]?.message ?? "Invalid input");
  return r.data;
}

/** The item's checklist, in order. */
export async function listChecklist(itemId: string): Promise<SubtaskView[]> {
  return db()
    .select({ id: subtasks.id, title: subtasks.title, done: subtasks.done })
    .from(subtasks)
    .where(eq(subtasks.itemId, itemId))
    .orderBy(asc(subtasks.sortOrder), asc(subtasks.createdAt));
}

async function liveItemOf(subtaskId: string): Promise<{ itemId: string; sortOrder: number }> {
  const [row] = await db()
    .select({ itemId: subtasks.itemId, sortOrder: subtasks.sortOrder })
    .from(subtasks)
    .innerJoin(items, eq(items.id, subtasks.itemId))
    .where(and(eq(subtasks.id, subtaskId), isNull(items.deletedAt)));
  if (!row) throw new NotFoundError("That step doesn't exist any more");
  return row;
}

export async function addSubtask(input: { itemId: string; title: string }, _ctx: ServiceContext) {
  const { itemId, title: t } = parse(addSchema, input);
  const [item] = await db().select({ id: items.id }).from(items).where(and(eq(items.id, itemId), isNull(items.deletedAt)));
  if (!item) throw new NotFoundError("That item doesn't exist (it may have been deleted)");
  const [{ next } = { next: 0 }] = await db()
    .select({ next: sql<number>`coalesce(max(${subtasks.sortOrder}) + 1, 0)::int` })
    .from(subtasks)
    .where(eq(subtasks.itemId, itemId));
  await db().insert(subtasks).values({ itemId, title: t, sortOrder: next });
  return listChecklist(itemId);
}

export async function updateSubtask(
  input: { id: string; title?: string; done?: boolean },
  ctx: ServiceContext,
) {
  const { id, ...patch } = parse(updateSchema, input);
  const { itemId } = await liveItemOf(id);
  if (patch.title !== undefined || patch.done !== undefined) {
    await db().update(subtasks).set({ ...patch, updatedAt: ctx.now }).where(eq(subtasks.id, id));
  }
  return listChecklist(itemId);
}

export async function deleteSubtask(id: string, _ctx: ServiceContext) {
  const { itemId } = await liveItemOf(parse(z.uuid(), id));
  await db().delete(subtasks).where(eq(subtasks.id, id));
  return listChecklist(itemId);
}

/** Swaps a step with its neighbour. */
export async function moveSubtask(input: { id: string; direction: "up" | "down" }, _ctx: ServiceContext) {
  const { id, direction } = parse(moveSchema, input);
  const { itemId } = await liveItemOf(id);
  const ordered = await db()
    .select({ id: subtasks.id })
    .from(subtasks)
    .where(eq(subtasks.itemId, itemId))
    .orderBy(asc(subtasks.sortOrder), asc(subtasks.createdAt));
  const index = ordered.findIndex((s) => s.id === id);
  const swapWith = direction === "up" ? index - 1 : index + 1;
  if (swapWith < 0 || swapWith >= ordered.length) return listChecklist(itemId);
  const ids = ordered.map((s) => s.id);
  [ids[index], ids[swapWith]] = [ids[swapWith]!, ids[index]!];
  await db().transaction(async (tx) => {
    for (const [i, subtaskId] of ids.entries()) {
      await tx.update(subtasks).set({ sortOrder: i }).where(eq(subtasks.id, subtaskId));
    }
  });
  return listChecklist(itemId);
}
