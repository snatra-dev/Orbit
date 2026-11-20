import "server-only";
import { and, asc, eq, gte, ilike, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { anchorDate, effectiveHorizon, type Horizon } from "@/lib/horizon";
import { parseQuickAdd } from "@/lib/quick-add/parse";
import { addLocalDays, daysBetween, localDateOf, startOfLocalDate, type LocalDate } from "@/lib/time";
import {
  createItemSchema,
  pinHorizonSchema,
  setStatusSchema,
  snoozeSchema,
  updateItemSchema,
  type CreateItemInput,
  type UpdateItemInput,
} from "@/lib/validation/items";
import { db, schema } from "../db";
import { NotFoundError, ValidationError } from "../errors";
import { listAreas } from "./areas";
import { syncItems } from "./calendar-sync";
import type { ServiceContext } from "./context";
import { materialiseSeries, SERIES_REMINDERS, windowDates } from "./series";

const { items, areas, tags, itemTags, subtasks } = schema;

export type ItemRow = typeof items.$inferSelect;
export type AreaSummary = Pick<typeof areas.$inferSelect, "id" | "name" | "slug" | "color" | "icon">;
export type SubtaskView = { id: string; title: string; done: boolean };
export type ItemView = ItemRow & {
  area: AreaSummary | null;
  tags: string[];
  subtasks: { total: number; done: number };
  /** The checklist itself, in order. */
  checklist: SubtaskView[];
  /** For an occurrence of a repeating series: the series' rule (RRULE subset). */
  repeat: string | null;
  /** Effective horizon (pin or computed) at the time of the read. */
  horizon: Horizon | null;
};

type Db = ReturnType<typeof db>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

function parse<T extends z.ZodType>(zodSchema: T, input: unknown): z.output<T> {
  const result = zodSchema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new ValidationError(issue?.message ?? "Invalid input");
  }
  return result.data;
}

/** Keeps task/event fields consistent: tasks have a deadline, events a start (and maybe an end). */
function normaliseDates<
  T extends { type: "task" | "event"; dueAt: Date | null; startAt: Date | null; endAt: Date | null },
>(v: T): T {
  if (v.type === "task") return { ...v, startAt: null, endAt: null };
  if (!v.startAt) throw new ValidationError("An event needs a start date");
  if (v.endAt && v.endAt < v.startAt) throw new ValidationError("End must be after the start");
  return { ...v, dueAt: null };
}

async function assertArea(areaId: string | null) {
  if (!areaId) return;
  const [row] = await db().select({ id: areas.id }).from(areas).where(eq(areas.id, areaId));
  if (!row) throw new ValidationError("That area doesn't exist");
}

async function setTags(tx: Tx, itemId: string, names: readonly string[]) {
  await tx.delete(itemTags).where(eq(itemTags.itemId, itemId));
  if (names.length === 0) return;
  await tx
    .insert(tags)
    .values(names.map((name) => ({ name })))
    .onConflictDoNothing({ target: tags.name });
  const rows = await tx.select({ id: tags.id }).from(tags).where(inArray(tags.name, [...names]));
  await tx.insert(itemTags).values(rows.map((t) => ({ itemId, tagId: t.id })));
}

async function getLiveRow(id: string): Promise<ItemRow> {
  const [row] = await db()
    .select()
    .from(items)
    .where(and(eq(items.id, id), isNull(items.deletedAt)));
  if (!row) throw new NotFoundError("That item doesn't exist (it may have been deleted)");
  return row;
}

/** Adds area, tags, subtask counts and the effective horizon to raw rows. */
async function hydrate(
  rows: { item: ItemRow; area: AreaSummary | null }[],
  now: Date,
): Promise<ItemView[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.item.id);

  const tagRows = await db()
    .select({ itemId: itemTags.itemId, name: tags.name })
    .from(itemTags)
    .innerJoin(tags, eq(tags.id, itemTags.tagId))
    .where(inArray(itemTags.itemId, ids))
    .orderBy(asc(tags.name));
  const subtaskRows = await db()
    .select({ id: subtasks.id, itemId: subtasks.itemId, title: subtasks.title, done: subtasks.done })
    .from(subtasks)
    .where(inArray(subtasks.itemId, ids))
    .orderBy(asc(subtasks.sortOrder), asc(subtasks.createdAt));
  const seriesIds = [...new Set(rows.map((r) => r.item.seriesId).filter((id): id is string => Boolean(id)))];
  const seriesRows = seriesIds.length
    ? await db()
        .select({ id: items.id, rrule: items.rrule })
        .from(items)
        .where(and(inArray(items.id, seriesIds), isNull(items.deletedAt)))
    : [];

  const tagsByItem = new Map<string, string[]>();
  for (const t of tagRows) tagsByItem.set(t.itemId, [...(tagsByItem.get(t.itemId) ?? []), t.name]);
  const checklists = new Map<string, SubtaskView[]>();
  for (const { itemId, ...sub } of subtaskRows) checklists.set(itemId, [...(checklists.get(itemId) ?? []), sub]);
  const ruleBySeries = new Map(seriesRows.map((r) => [r.id, r.rrule]));

  return rows.map(({ item, area }) => {
    const checklist = checklists.get(item.id) ?? [];
    return {
      ...item,
      area,
      tags: tagsByItem.get(item.id) ?? [],
      subtasks: { total: checklist.length, done: checklist.filter((c) => c.done).length },
      checklist,
      repeat: item.seriesId ? (ruleBySeries.get(item.seriesId) ?? null) : null,
      horizon: effectiveHorizon(item, now),
    };
  });
}

const areaColumns = {
  id: areas.id,
  name: areas.name,
  slug: areas.slug,
  color: areas.color,
  icon: areas.icon,
};

/** Soonest first; undated last; then priority, then oldest. */
const defaultOrder = [
  sql`coalesce(${items.dueAt}, ${items.startAt}) asc nulls last`,
  asc(items.priority),
  asc(items.createdAt),
];

function selectItems() {
  return db()
    .select({ item: items, area: areaColumns })
    .from(items)
    .leftJoin(areas, eq(areas.id, items.areaId));
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function getItem(id: string, ctx: Pick<ServiceContext, "now">): Promise<ItemView> {
  // Series templates (rrule set) are internal: only their occurrences are shown.
  const rows = await selectItems().where(and(eq(items.id, id), isNull(items.deletedAt), isNull(items.rrule)));
  const [view] = await hydrate(rows, ctx.now);
  if (!view) throw new NotFoundError("That item doesn't exist (it may have been deleted)");
  return view;
}

export type ListFilters = {
  /** `open` = to do or in progress (default). */
  status?: "open" | "done" | "all";
  areaSlug?: string;
  query?: string;
  type?: "task" | "event";
  /** With status "done": only items finished on or after this instant. */
  doneSince?: Date;
};

const OPEN_STATUSES = ["todo", "in_progress"] as const;

export async function listItems(
  filters: ListFilters,
  ctx: Pick<ServiceContext, "now">,
): Promise<ItemView[]> {
  const conditions = [isNull(items.deletedAt), isNull(items.rrule)];
  const status = filters.status ?? "open";
  if (status === "open") conditions.push(inArray(items.status, [...OPEN_STATUSES]));
  if (status === "done") conditions.push(inArray(items.status, ["done", "dropped"]));
  if (filters.areaSlug) conditions.push(eq(areas.slug, filters.areaSlug));
  if (filters.type) conditions.push(eq(items.type, filters.type));
  if (filters.doneSince) conditions.push(gte(items.completedAt, filters.doneSince));
  const query = filters.query?.trim();
  if (query) {
    const pattern = `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conditions.push(or(ilike(items.title, pattern), ilike(items.notes, pattern))!);
  }

  const rows = await selectItems()
    .where(and(...conditions))
    .orderBy(...defaultOrder);
  return hydrate(rows, ctx.now);
}

export type Dashboard = {
  overdue: ItemView[];
  today: ItemView[];
  week: ItemView[];
  /** The next few deadlines after today, for the countdown cards. */
  countdowns: ItemView[];
  doneToday: number;
};

export function isOverdue(item: ItemRow, now: Date): boolean {
  if (item.type !== "task" || !item.dueAt) return false;
  if (item.status !== "todo" && item.status !== "in_progress") return false;
  return item.allDay
    ? daysBetween(localDateOf(now), localDateOf(item.dueAt)) < 0
    : item.dueAt.getTime() < now.getTime();
}

export async function getDashboard(ctx: Pick<ServiceContext, "now">): Promise<Dashboard> {
  const open = await listItems({ status: "open" }, ctx);
  const today = localDateOf(ctx.now);

  const overdue = open.filter((i) => isOverdue(i, ctx.now));
  const rest = open.filter((i) => !isOverdue(i, ctx.now));
  const countdowns = rest
    .filter((i) => {
      const when = anchorDate(i);
      if (!when) return false;
      const days = daysBetween(today, localDateOf(when));
      // Repeating items (weekly lab…) would crowd out the real deadlines.
      return i.type === "task" && !i.seriesId && days > 0 && days <= 60;
    })
    .slice(0, 4);

  const [done] = await db()
    .select({ count: sql<number>`count(*)::int` })
    .from(items)
    .where(
      and(
        isNull(items.deletedAt),
        isNull(items.rrule),
        eq(items.status, "done"),
        isNotNull(items.completedAt),
        gte(items.completedAt, startOfLocalDate(today)),
      ),
    );

  return {
    overdue,
    today: rest.filter((i) => i.horizon === "today"),
    week: rest.filter((i) => i.horizon === "week"),
    countdowns,
    doneToday: done?.count ?? 0,
  };
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------
// Every write ends with syncItems(ids): Google Calendar follows the item (never fails the write).
// Reminder dates (Phase 5) are computed on the fly from reminder_anchor_on, so nothing to do there.

export async function createItem(input: CreateItemInput, ctx: ServiceContext): Promise<ItemView> {
  const data = normaliseDates(parse(createItemSchema, input));
  await assertArea(data.areaId);
  if (data.rrule) {
    const at = anchorDate(data);
    if (!at) throw new ValidationError("A repeating item needs a date");
    if (windowDates(data.rrule, localDateOf(at), localDateOf(ctx.now)).length === 0) {
      throw new ValidationError("That repeat has no dates from today on");
    }
  }

  const id = await db().transaction(async (tx) => {
    const [row] = await tx
      .insert(items)
      .values({
        type: data.type,
        title: data.title,
        notes: data.notes,
        status: data.status,
        priority: data.priority,
        areaId: data.areaId,
        dueAt: data.dueAt,
        startAt: data.startAt,
        endAt: data.endAt,
        allDay: data.allDay,
        horizonPin: data.horizonPin,
        links: data.links,
        rrule: data.rrule,
        // Repeating items: the day before and the day itself (the deadline rule would remind
        // about occurrences weeks ahead, every week). Changeable per item.
        ...(data.rrule ? SERIES_REMINDERS : {}),
        source: ctx.source,
        reminderAnchorOn: localDateOf(ctx.now),
        completedAt: data.status === "done" ? ctx.now : null,
      })
      .returning({ id: items.id });
    const itemId = row!.id;
    await setTags(tx, itemId, data.tags);
    if (data.subtasks.length) {
      await tx
        .insert(subtasks)
        .values(data.subtasks.map((title, i) => ({ itemId, title, sortOrder: i })));
    }
    return itemId;
  });

  if (data.rrule) {
    // A repeat is stored as a hidden template; hand back its first real occurrence.
    const first = await materialiseSeries(id, ctx);
    return getItem(first!, ctx);
  }
  await syncItems([id]);
  return getItem(id, ctx);
}

export async function updateItem(input: UpdateItemInput, ctx: ServiceContext): Promise<ItemView> {
  const id = await writeItemUpdate(input, ctx);
  return getItem(id, ctx);
}

/** The update itself, without reading the result back (also used on hidden series templates). */
export async function writeItemUpdate(input: UpdateItemInput, ctx: ServiceContext): Promise<string> {
  const { id, tags: tagNames, ...patch } = parse(updateItemSchema, input);
  const existing = await getLiveRow(id);
  if (patch.areaId !== undefined) await assertArea(patch.areaId);

  const merged = normaliseDates({
    type: patch.type ?? existing.type,
    dueAt: patch.dueAt !== undefined ? patch.dueAt : existing.dueAt,
    startAt: patch.startAt !== undefined ? patch.startAt : existing.startAt,
    endAt: patch.endAt !== undefined ? patch.endAt : existing.endAt,
  });

  const before = anchorDate(existing)?.getTime() ?? null;
  const after = anchorDate(merged)?.getTime() ?? null;
  const status = patch.status ?? existing.status;

  await db().transaction(async (tx) => {
    await tx
      .update(items)
      .set({
        ...patch,
        ...merged,
        // New deadline → reminder spacing restarts from today (docs/REMINDERS.md).
        ...(before !== after ? { reminderAnchorOn: localDateOf(ctx.now), snoozedUntil: null } : {}),
        completedAt:
          status === "done" ? (existing.status === "done" ? existing.completedAt : ctx.now) : null,
      })
      .where(eq(items.id, id));
    if (tagNames) await setTags(tx, id, tagNames);
  });
  await syncItems([id]);
  return id;
}

export async function setStatus(
  input: { id: string; status: ItemRow["status"] },
  ctx: ServiceContext,
): Promise<ItemView> {
  const { id, status } = parse(setStatusSchema, input);
  return updateItem({ id, status }, ctx);
}

export async function pinHorizon(
  input: { id: string; horizon: Horizon | null },
  ctx: ServiceContext,
): Promise<ItemView> {
  const { id, horizon } = parse(pinHorizonSchema, input);
  return updateItem({ id, horizonPin: horizon }, ctx);
}

/** Soft delete: recoverable with restoreItem, purged after 30 days. */
export async function deleteItem(id: string, ctx: ServiceContext): Promise<{ id: string; title: string }> {
  const [row] = await db()
    .update(items)
    .set({ deletedAt: ctx.now })
    .where(and(eq(items.id, id), isNull(items.deletedAt)))
    .returning({ id: items.id, title: items.title });
  if (!row) throw new NotFoundError("That item doesn't exist (it may have been deleted)");
  await syncItems([row.id]);
  return row;
}

export async function restoreItem(id: string, ctx: ServiceContext): Promise<ItemView> {
  const [row] = await db()
    .update(items)
    .set({ deletedAt: null })
    .where(and(eq(items.id, id), isNotNull(items.deletedAt)))
    .returning({ id: items.id });
  if (!row) throw new NotFoundError("Nothing to restore");
  await syncItems([row.id]);
  return getItem(row.id, ctx);
}

/** Natural-language add: "DBMS assignment due fri 11:59pm #academics p1". */
export async function quickAdd(text: string, ctx: ServiceContext): Promise<ItemView> {
  const areaList = await listAreas();
  const parsed = parseQuickAdd(text, { now: ctx.now, areaSlugs: areaList.map((a) => a.slug) });
  if (!parsed.title) throw new ValidationError("Add a title as well as the date or tags");
  const area = areaList.find((a) => a.slug === parsed.areaSlug);
  return createItem(
    {
      type: parsed.type,
      title: parsed.title,
      dueAt: parsed.dueAt,
      startAt: parsed.startAt,
      endAt: parsed.endAt,
      allDay: parsed.allDay,
      areaId: area?.id ?? null,
      priority: parsed.priority ?? 2,
      tags: parsed.tags,
      rrule: parsed.rrule,
    },
    ctx,
  );
}

/**
 * Command-palette search: open items first, then finished ones; a repeating series shows
 * only its next occurrence.
 */
export async function searchItems(query: string, ctx: Pick<ServiceContext, "now">, limit = 8) {
  if (!query.trim()) return [];
  const found = await listItems({ status: "all", query: query.slice(0, 100) }, ctx);
  const open = (i: ItemView) => i.status === "todo" || i.status === "in_progress";
  const seen = new Set<string>();
  return [...found.filter(open), ...found.filter((i) => !open(i))]
    .filter((i) => {
      if (!i.seriesId) return true;
      if (seen.has(i.seriesId)) return false;
      seen.add(i.seriesId);
      return true;
    })
    .slice(0, limit);
}

/**
 * Everything dated within [from, to] (IST dates, inclusive), any status, for the
 * calendar. Events that start before `from` but run into it are included.
 */
export async function listItemsInRange(
  range: { from: LocalDate; to: LocalDate },
  ctx: Pick<ServiceContext, "now">,
): Promise<ItemView[]> {
  const start = startOfLocalDate(range.from);
  const end = startOfLocalDate(addLocalDays(range.to, 1));
  const anchor = sql`coalesce(${items.dueAt}, ${items.startAt})`;
  const rows = await selectItems()
    .where(
      and(
        isNull(items.deletedAt),
        isNull(items.rrule),
        sql`${anchor} < ${end.toISOString()}::timestamptz`,
        sql`coalesce(${items.endAt}, ${anchor}) >= ${start.toISOString()}::timestamptz`,
      ),
    )
    .orderBy(...defaultOrder);
  return hydrate(rows, ctx.now);
}

/**
 * Snooze: no reminders until `until` (an IST date; default tomorrow). `null` or a date that
 * is not in the future clears it.
 * The reminder run (Phase 5) skips items whose snoozed_until is after today.
 */
export async function snoozeItem(
  input: { id: string; until?: LocalDate | null },
  ctx: ServiceContext,
): Promise<ItemView> {
  const { id, until } = parse(snoozeSchema, input);
  const row = await getLiveRow(id);
  if (row.status === "done" || row.status === "dropped") {
    throw new ValidationError("Finished items have no reminders to snooze");
  }
  const date = until === undefined ? addLocalDays(localDateOf(ctx.now), 1) : until;
  // A date that has already arrived means "not snoozed" (e.g. undoing back to an old snooze).
  const snoozedUntil = date !== null && date > localDateOf(ctx.now) ? date : null;
  await db().update(items).set({ snoozedUntil }).where(eq(items.id, id));
  return getItem(id, ctx);
}
