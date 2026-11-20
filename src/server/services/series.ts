import "server-only";
import { and, eq, gt, inArray, isNotNull, isNull } from "drizzle-orm";
import { anchorDate } from "@/lib/horizon";
import { isValidRRule, occurrencesBetween, parseRRule } from "@/lib/recurrence";
import { addLocalDays, instantFromLocal, localDateOf, localParts, type LocalDate } from "@/lib/time";
import type { ItemFormOutput, UpdateItemInput } from "@/lib/validation/items";
import { db, schema } from "../db";
import { NotFoundError, ValidationError } from "../errors";
import { syncItems } from "./calendar-sync";
import type { ServiceContext } from "./context";
import { getItem, updateItem, writeItemUpdate, type ItemRow, type ItemView } from "./items";

/**
 * Repeating items (CLAUDE.md → Recurrence). A series is a hidden *template* row with
 * `rrule` set; each date becomes a normal item (`series_id` + `occurrence_on`) with its
 * own status, reminders and (Phase 4) calendar event. Occurrences are materialised for a
 * rolling window: on create here, and by the daily tick (Phase 5) via materialiseAllSeries.
 */
export const SERIES_WINDOW_DAYS = 56;

/** Default reminders for repeating items: the day before and the day itself. */
export const SERIES_REMINDERS = { reminderMode: "custom" as const, reminderConfig: { daysBefore: [1] } };

const { items, itemTags, subtasks } = schema;

function seriesStart(template: ItemRow): LocalDate {
  const at = anchorDate(template);
  if (!at) throw new ValidationError("A repeating item needs a date");
  return localDateOf(at);
}

/** Dates to have materialised: from today (or the series start) to the end of the window. */
export function windowDates(rrule: string, start: LocalDate, today: LocalDate): LocalDate[] {
  const from = start > today ? start : today;
  const windowEnd = addLocalDays(today, SERIES_WINDOW_DAYS);
  return occurrencesBetween(parseRRule(rrule), start, from, windowEnd > start ? windowEnd : start);
}

/** The template's time of day and duration, moved onto another date. */
function datesOn(source: Pick<ItemRow, "type" | "dueAt" | "startAt" | "endAt" | "allDay">, date: LocalDate) {
  const at = anchorDate(source)!;
  const moved = instantFromLocal(date, source.allDay ? null : localParts(at).time);
  const end =
    source.type === "event" && source.endAt && source.startAt
      ? new Date(moved.getTime() + (source.endAt.getTime() - source.startAt.getTime()))
      : null;
  return source.type === "event"
    ? { dueAt: null, startAt: moved, endAt: end }
    : { dueAt: moved, startAt: null, endAt: null };
}

async function getTemplate(id: string): Promise<ItemRow> {
  const [row] = await db()
    .select()
    .from(items)
    .where(and(eq(items.id, id), isNotNull(items.rrule), isNull(items.deletedAt)));
  if (!row) throw new NotFoundError("That repeating series no longer exists");
  return row;
}

/**
 * Creates any missing occurrences in the window (existing ones, including deleted ones,
 * are left alone thanks to the unique (series_id, occurrence_on) index).
 * Returns the id of the first occurrence in the window, or null if the series has ended.
 */
export async function materialiseSeries(templateId: string, ctx: Pick<ServiceContext, "now">) {
  const template = await getTemplate(templateId);
  const dates = windowDates(template.rrule!, seriesStart(template), localDateOf(ctx.now));
  if (dates.length === 0) return null;

  const tagRows = await db().select({ tagId: itemTags.tagId }).from(itemTags).where(eq(itemTags.itemId, template.id));
  const checklist = await db()
    .select({ title: subtasks.title, sortOrder: subtasks.sortOrder })
    .from(subtasks)
    .where(eq(subtasks.itemId, template.id));

  const createdIds = await db().transaction(async (tx) => {
    const created = await tx
      .insert(items)
      .values(
        dates.map((date) => ({
          type: template.type,
          title: template.title,
          notes: template.notes,
          priority: template.priority,
          areaId: template.areaId,
          allDay: template.allDay,
          links: template.links,
          source: template.source,
          reminderMode: template.reminderMode,
          reminderConfig: template.reminderConfig,
          reminderAnchorOn: localDateOf(ctx.now),
          seriesId: template.id,
          occurrenceOn: date,
          ...datesOn(template, date),
        })),
      )
      .onConflictDoNothing()
      .returning({ id: items.id });
    if (created.length === 0) return [];
    if (tagRows.length) {
      await tx.insert(itemTags).values(created.flatMap((c) => tagRows.map((t) => ({ itemId: c.id, tagId: t.tagId }))));
    }
    if (checklist.length) {
      await tx
        .insert(subtasks)
        .values(created.flatMap((c) => checklist.map((s) => ({ itemId: c.id, title: s.title, sortOrder: s.sortOrder }))));
    }
    return created.map((c) => c.id);
  });
  await syncItems(createdIds);

  const [first] = await db()
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.seriesId, template.id), eq(items.occurrenceOn, dates[0]!), isNull(items.deletedAt)));
  return first?.id ?? null;
}

/** For the daily tick: top up every live series. Returns how many series were checked. */
export async function materialiseAllSeries(ctx: Pick<ServiceContext, "now">): Promise<number> {
  const templates = await db()
    .select({ id: items.id })
    .from(items)
    .where(and(isNotNull(items.rrule), isNull(items.deletedAt)));
  for (const t of templates) await materialiseSeries(t.id, ctx);
  return templates.length;
}

/** Turns a one-off item into the first occurrence of a new series. */
export async function makeRecurring(input: { id: string; rrule: string }, ctx: ServiceContext): Promise<ItemView> {
  if (!isValidRRule(input.rrule)) throw new ValidationError("That repeat rule isn't supported");
  const [item] = await db()
    .select()
    .from(items)
    .where(and(eq(items.id, input.id), isNull(items.deletedAt), isNull(items.rrule)));
  if (!item) throw new NotFoundError("That item doesn't exist (it may have been deleted)");
  if (item.seriesId) throw new ValidationError("This item already repeats");
  const start = seriesStart(item);

  const templateId = await db().transaction(async (tx) => {
    const { id: _id, createdAt: _c, updatedAt: _u, ...fields } = item;
    const [template] = await tx
      .insert(items)
      .values({
        ...fields,
        ...(item.reminderMode === "auto" ? SERIES_REMINDERS : {}),
        rrule: input.rrule,
        status: "todo",
        completedAt: null,
        horizonPin: null,
      })
      .returning({ id: items.id });
    const tId = template!.id;
    const tagRows = await tx.select({ tagId: itemTags.tagId }).from(itemTags).where(eq(itemTags.itemId, item.id));
    if (tagRows.length) await tx.insert(itemTags).values(tagRows.map((t) => ({ itemId: tId, tagId: t.tagId })));
    const checklist = await tx
      .select({ title: subtasks.title, sortOrder: subtasks.sortOrder })
      .from(subtasks)
      .where(eq(subtasks.itemId, item.id));
    if (checklist.length) await tx.insert(subtasks).values(checklist.map((s) => ({ ...s, itemId: tId })));
    await tx.update(items).set({ seriesId: tId, occurrenceOn: start }).where(eq(items.id, item.id));
    return tId;
  });

  await materialiseSeries(templateId, ctx);
  return getItem(item.id, ctx);
}

/** Ends a series: removes its later open occurrences, keeps this one and anything done. */
export async function stopRepeating(id: string, ctx: ServiceContext): Promise<{ removed: number }> {
  const [row] = await db().select().from(items).where(and(eq(items.id, id), isNull(items.deletedAt)));
  if (!row) throw new NotFoundError("That item doesn't exist (it may have been deleted)");
  const templateId = row.rrule ? row.id : row.seriesId;
  if (!templateId) throw new ValidationError("This item doesn't repeat");
  await getTemplate(templateId).catch(() => {
    throw new ValidationError("This item doesn't repeat any more");
  });
  const after = row.occurrenceOn ?? localDateOf(ctx.now);

  const removedIds = await db().transaction(async (tx) => {
    await tx.update(items).set({ deletedAt: ctx.now }).where(eq(items.id, templateId));
    const removed = await tx
      .update(items)
      .set({ deletedAt: ctx.now })
      .where(
        and(
          eq(items.seriesId, templateId),
          gt(items.occurrenceOn, after),
          eq(items.status, "todo"),
          isNull(items.deletedAt),
        ),
      )
      .returning({ id: items.id });
    return removed.map((r) => r.id);
  });
  await syncItems(removedIds);
  return { removed: removedIds.length };
}

/**
 * "Apply to future ones too": copies this occurrence's details (title, notes, area,
 * priority, tags, links, time of day, duration) to the template and to every later
 * occurrence that is still open. Dates stay on their own days.
 */
export async function applyToFutureOccurrences(id: string, ctx: ServiceContext): Promise<number> {
  const source = await getItem(id, ctx);
  if (!source.seriesId || !source.occurrenceOn) throw new ValidationError("This item doesn't repeat");
  const template = await getTemplate(source.seriesId);

  const later = await db()
    .select({ id: items.id, occurrenceOn: items.occurrenceOn })
    .from(items)
    .where(
      and(
        eq(items.seriesId, template.id),
        gt(items.occurrenceOn, source.occurrenceOn),
        inArray(items.status, ["todo", "in_progress"]),
        isNull(items.deletedAt),
      ),
    );

  const shared = {
    type: source.type,
    title: source.title,
    notes: source.notes,
    priority: source.priority,
    areaId: source.areaId,
    links: source.links,
    tags: source.tags,
    allDay: source.allDay,
  } satisfies Partial<UpdateItemInput>;

  const targets = [
    { id: template.id, date: seriesStart(template) },
    ...later.map((r) => ({ id: r.id, date: r.occurrenceOn! })),
  ];
  for (const target of targets) {
    await writeItemUpdate({ id: target.id, ...shared, ...datesOn(source, target.date) }, ctx);
  }
  return later.length;
}

/** rrule: start repeating (items that don't repeat yet); applyToSeries: also update later occurrences. */
export type SaveItemInput = ItemFormOutput;

/** What the edit sheet's Save does: update, then optionally start or update the series. */
export async function saveItem(input: SaveItemInput, ctx: ServiceContext): Promise<ItemView> {
  const { rrule, applyToSeries, ...update } = input;
  const saved = await updateItem(update, ctx);
  if (applyToSeries && saved.seriesId) await applyToFutureOccurrences(saved.id, ctx);
  if (rrule && !saved.seriesId) await makeRecurring({ id: saved.id, rrule }, ctx);
  return getItem(saved.id, ctx);
}
