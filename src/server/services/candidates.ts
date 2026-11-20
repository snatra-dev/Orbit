import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { dedupeKey, findLikelyDuplicate } from "@/lib/extract/duplicates";
import type { ExtractedCandidate } from "@/lib/extract/types";
import { gmailThreadUrl, type ParsedEmail } from "@/lib/gmail/message";
import { candidateEditSchema, type CandidateEditInput } from "@/lib/validation/candidates";
import { db, schema } from "../db";
import { NotFoundError, ValidationError } from "../errors";
import { listAreas } from "./areas";
import type { ServiceContext } from "./context";
import { getConnection } from "./google";
import { createItem, getItem, listItems, updateItem, type ItemView } from "./items";

/**
 * The Review inbox. Extractors propose; nothing becomes an item until the user approves it
 * (as-is or edited), merges it into an existing item, or rejects it.
 */

const { candidates, items, areas } = schema;
export type CandidateRow = typeof candidates.$inferSelect;
export type CandidateView = CandidateRow & {
  suggestedArea: { id: string; name: string; slug: string; color: string; icon: string } | null;
  duplicateOf: { id: string; title: string; dueAt: Date | null; startAt: Date | null; allDay: boolean } | null;
  gmailUrl: string;
};

const at = (c: Pick<CandidateRow, "dueAt" | "startAt">) => c.dueAt ?? c.startAt;

// ---------------------------------------------------------------------------
// Adding (from a scan)
// ---------------------------------------------------------------------------

/**
 * Stores what an extractor found in one email. Skips repeats (same email + title + date) and
 * finds that match a candidate already waiting for review; flags likely duplicates of
 * existing items so the inbox can offer Merge.
 */
export async function addCandidates(
  email: ParsedEmail,
  found: readonly ExtractedCandidate[],
  extractor: "heuristic" | "llm",
  ctx: Pick<ServiceContext, "now">,
): Promise<number> {
  if (found.length === 0) return 0;
  const areaBySlug = new Map((await listAreas()).map((a) => [a.slug, a.id]));
  const open = (await listItems({ status: "open" }, ctx)).map((i) => ({ id: i.id, title: i.title, at: at(i) }));
  const pending = (
    await db()
      .select({ id: candidates.id, title: candidates.title, dueAt: candidates.dueAt, startAt: candidates.startAt })
      .from(candidates)
      .where(eq(candidates.status, "pending"))
  ).map((c) => ({ id: c.id, title: c.title, at: at(c) }));

  let added = 0;
  for (const c of found) {
    const when = c.dueAt ?? c.startAt;
    // The same thing announced in another email is already waiting for review.
    if (findLikelyDuplicate({ title: c.title, at: when }, pending)) continue;
    const duplicate = findLikelyDuplicate({ title: c.title, at: when }, open);
    const [row] = await db()
      .insert(candidates)
      .values({
        type: c.type,
        title: c.title,
        dueAt: c.dueAt,
        startAt: c.startAt,
        endAt: c.endAt,
        allDay: c.allDay,
        suggestedAreaId: (c.areaSlug && areaBySlug.get(c.areaSlug)) || null,
        confidence: c.confidence,
        extractor,
        snippet: c.snippet,
        gmailMessageId: email.id,
        gmailThreadId: email.threadId,
        emailSubject: email.subject.slice(0, 500),
        emailFrom: email.from.slice(0, 300),
        emailDate: email.date,
        dedupeKey: dedupeKey(email.id, c.title, when),
        duplicateOfItemId: duplicate?.id ?? null,
      })
      .onConflictDoNothing({ target: candidates.dedupeKey })
      .returning({ id: candidates.id });
    if (row) {
      added++;
      pending.push({ id: row.id, title: c.title, at: when });
    }
  }
  return added;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export async function listCandidates(status: CandidateRow["status"] = "pending", limit = 200): Promise<CandidateView[]> {
  const rows = await db()
    .select()
    .from(candidates)
    .where(eq(candidates.status, status))
    .orderBy(status === "pending" ? asc(sql`coalesce(${candidates.dueAt}, ${candidates.startAt})`) : desc(candidates.resolvedAt))
    .limit(limit);
  if (rows.length === 0) return [];

  const areaIds = [...new Set(rows.map((r) => r.suggestedAreaId).filter((x): x is string => Boolean(x)))];
  const itemIds = [...new Set(rows.map((r) => r.duplicateOfItemId).filter((x): x is string => Boolean(x)))];
  const areaRows = areaIds.length
    ? await db().select({ id: areas.id, name: areas.name, slug: areas.slug, color: areas.color, icon: areas.icon }).from(areas).where(inArray(areas.id, areaIds))
    : [];
  const itemRows = itemIds.length
    ? await db()
        .select({ id: items.id, title: items.title, dueAt: items.dueAt, startAt: items.startAt, allDay: items.allDay, deletedAt: items.deletedAt })
        .from(items)
        .where(inArray(items.id, itemIds))
    : [];
  const account = (await getConnection("gmail"))?.googleEmail ?? null;

  return rows.map((r) => {
    const dup = itemRows.find((i) => i.id === r.duplicateOfItemId && !i.deletedAt);
    return {
      ...r,
      suggestedArea: areaRows.find((a) => a.id === r.suggestedAreaId) ?? null,
      duplicateOf: dup ? { id: dup.id, title: dup.title, dueAt: dup.dueAt, startAt: dup.startAt, allDay: dup.allDay } : null,
      gmailUrl: gmailThreadUrl(r.gmailThreadId, account),
    };
  });
}

export async function countPending(): Promise<number> {
  const [row] = await db()
    .select({ n: sql<number>`count(*)::int` })
    .from(candidates)
    .where(eq(candidates.status, "pending"));
  return row?.n ?? 0;
}

async function getPending(id: string): Promise<CandidateRow> {
  const [row] = await db().select().from(candidates).where(eq(candidates.id, id));
  if (!row) throw new NotFoundError("That suggestion doesn't exist");
  if (row.status !== "pending") throw new ValidationError(`That suggestion was already ${row.status}`);
  return row;
}

/** Notes and link that keep the item traceable to its email. */
function provenance(c: CandidateRow, account: string | null) {
  const url = gmailThreadUrl(c.gmailThreadId, account);
  return {
    url,
    notes: `From email “${c.emailSubject}” — ${c.emailFrom}\n\n> ${c.snippet.replace(/\n/g, " ")}`,
  };
}

async function resolve(id: string, status: "approved" | "merged" | "rejected", itemId: string | null, ctx: Pick<ServiceContext, "now">) {
  await db().update(candidates).set({ status, itemId, resolvedAt: ctx.now }).where(eq(candidates.id, id));
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

/**
 * Approve as-is, or with the user's edits. Creates the item through the normal items service
 * (so it gets its calendar event and reminders), marked as coming from Gmail.
 */
export async function approveCandidate(
  input: { id: string; edits?: CandidateEditInput },
  ctx: ServiceContext,
): Promise<ItemView> {
  const c = await getPending(input.id);
  let fields = {
    title: c.title,
    type: c.type,
    dueAt: c.dueAt,
    startAt: c.startAt,
    endAt: c.endAt,
    allDay: c.allDay,
    areaId: c.suggestedAreaId,
    priority: 2,
  };
  if (input.edits) {
    const parsed = candidateEditSchema.safeParse(input.edits);
    if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? "Check the details");
    fields = parsed.data;
  }
  const account = (await getConnection("gmail"))?.googleEmail ?? null;
  const { url, notes } = provenance(c, account);
  const item = await createItem(
    { ...fields, notes, links: [{ url, label: "Email" }] },
    { now: ctx.now, source: "gmail" },
  );
  await db().update(items).set({ sourceRef: c.gmailMessageId }).where(eq(items.id, item.id));
  await resolve(c.id, "approved", item.id, ctx);
  return getItem(item.id, ctx);
}

/**
 * "This email is about an item I already have": adds the email link and snippet to the item.
 * The item keeps its own date, unless it has none (then it takes the email's).
 */
export async function mergeCandidate(input: { id: string; itemId: string }, ctx: ServiceContext): Promise<ItemView> {
  const c = await getPending(input.id);
  const target = await getItem(input.itemId, ctx);
  const account = (await getConnection("gmail"))?.googleEmail ?? null;
  const { url, notes } = provenance(c, account);
  const hasDate = Boolean(target.dueAt ?? target.startAt);
  const sameType = target.type === c.type;
  const updated = await updateItem(
    {
      id: target.id,
      notes: [target.notes?.trim(), notes].filter(Boolean).join("\n\n"),
      links: target.links.some((l) => l.url === url) ? target.links : [...target.links, { url, label: "Email" }].slice(0, 20),
      ...(!hasDate && sameType ? { dueAt: c.dueAt, startAt: c.startAt, endAt: c.endAt, allDay: c.allDay } : {}),
    },
    { now: ctx.now, source: "gmail" },
  );
  await resolve(c.id, "merged", target.id, ctx);
  return updated;
}

export async function rejectCandidate(id: string, ctx: Pick<ServiceContext, "now">) {
  const c = await getPending(id);
  await resolve(c.id, "rejected", null, ctx);
  return { id: c.id, title: c.title };
}

/** Undo for a reject (or a mistaken approve isn't undone here: delete the item instead). */
export async function restoreCandidate(id: string) {
  const [row] = await db()
    .update(candidates)
    .set({ status: "pending", resolvedAt: null, itemId: null })
    .where(and(eq(candidates.id, id), eq(candidates.status, "rejected")))
    .returning({ id: candidates.id });
  if (!row) throw new NotFoundError("Nothing to restore");
}
