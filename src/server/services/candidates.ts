import "server-only";
import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { dedupeKey, findLikelyDuplicate } from "@/lib/extract/duplicates";
import type { ExtractedCandidate } from "@/lib/extract/types";
import { gmailSearchUrl, gmailThreadUrl, searchableSubject, type ParsedEmail } from "@/lib/gmail/message";
import { localParts } from "@/lib/time";
import { candidateEditSchema, emailItemSchema, type CandidateEditInput, type EmailItemInput } from "@/lib/validation/candidates";
import { db, schema } from "../db";
import { NotFoundError, ValidationError } from "../errors";
import { listAreas } from "./areas";
import type { ServiceContext } from "./context";
import { getConnection } from "./google";
import { findDatesInEmail } from "./gmail";
import { createItem, getItem, listItems, updateItem, type ItemView } from "./items";

/**
 * The Review inbox. Extractors propose; nothing becomes an item until the user approves it
 * (as-is or edited), merges it into an existing item, or rejects it.
 */

const { candidates, items, areas, emails } = schema;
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
  const urls = await candidateUrls(rows);

  return rows.map((r) => {
    const dup = itemRows.find((i) => i.id === r.duplicateOfItemId && !i.deletedAt);
    return {
      ...r,
      suggestedArea: areaRows.find((a) => a.id === r.suggestedAreaId) ?? null,
      duplicateOf: dup ? { id: dup.id, title: dup.title, dueAt: dup.dueAt, startAt: dup.startAt, allDay: dup.allDay } : null,
      gmailUrl: urls.get(r.id)!,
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

/**
 * "Open in Gmail" for each suggestion: the same direct thread link All mail uses.
 * A suggestion found in a previously connected Gmail (e.g. a forwarded copy in the personal
 * mailbox) has ids this mailbox doesn't know, so it's matched to the same email in All mail
 * (same subject, sent within two days) and re-pointed to it for good. One with no match
 * (older than All mail) links to a Gmail search for its subject.
 */
async function candidateUrls(
  rows: Pick<CandidateRow, "id" | "gmailMessageId" | "gmailThreadId" | "emailSubject" | "emailDate">[],
): Promise<Map<string, string>> {
  const account = (await getConnection("gmail"))?.googleEmail ?? null;
  if (rows.length === 0) return new Map();
  const known = new Set(
    (await db().select({ id: emails.gmailMessageId }).from(emails).where(inArray(emails.gmailMessageId, rows.map((r) => r.gmailMessageId)))).map(
      (e) => e.id,
    ),
  );
  const urls = new Map<string, string>();
  const unknown = rows.filter((r) => !known.has(r.gmailMessageId));
  for (const r of rows) if (known.has(r.gmailMessageId)) urls.set(r.id, gmailThreadUrl(r.gmailThreadId, account));
  if (unknown.length) {
    const day = 86_400_000;
    const times = unknown.map((r) => r.emailDate.getTime());
    const nearby = await db()
      .select({ messageId: emails.gmailMessageId, threadId: emails.gmailThreadId, subject: emails.subject, sentAt: emails.sentAt })
      .from(emails)
      .where(and(gte(emails.sentAt, new Date(Math.min(...times) - 2 * day)), lte(emails.sentAt, new Date(Math.max(...times) + 2 * day))));
    const key = (subject: string) => searchableSubject(subject).toLowerCase();
    for (const r of unknown) {
      const match = nearby.find((e) => key(e.subject) === key(r.emailSubject) && Math.abs(e.sentAt.getTime() - r.emailDate.getTime()) <= 2 * day);
      if (!match) {
        urls.set(r.id, gmailSearchUrl(r.emailSubject, account));
        continue;
      }
      await db()
        .update(candidates)
        .set({ gmailMessageId: match.messageId, gmailThreadId: match.threadId })
        .where(eq(candidates.gmailMessageId, r.gmailMessageId));
      urls.set(r.id, gmailThreadUrl(match.threadId, account));
    }
  }
  return urls;
}

/** Notes and link that keep the item traceable to its email. */
async function provenance(c: CandidateRow) {
  const url = (await candidateUrls([c])).get(c.id)!;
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
  const { url, notes } = await provenance(c);
  const item = await createItem(
    { ...fields, notes, links: [{ url, label: "Email" }] },
    { now: ctx.now, source: "gmail" },
  );
  await db().update(items).set({ sourceRef: c.gmailMessageId }).where(eq(items.id, item.id));
  await resolve(c.id, "approved", item.id, ctx);
  return getItem(item.id, ctx);
}

/**
 * "Add all" for one email's suggestions, each as-is or with its own edits. Every one is
 * checked before any is added, so a mistake in one card adds nothing.
 */
export async function approveCandidates(
  list: readonly { id: string; edits?: CandidateEditInput }[],
  ctx: ServiceContext,
): Promise<ItemView[]> {
  if (list.length === 0) throw new ValidationError("Nothing to add");
  if (list.length > 20) throw new ValidationError("Add at most 20 at once");
  for (const entry of list) {
    const c = await getPending(entry.id);
    if (!entry.edits) continue;
    const parsed = candidateEditSchema.safeParse(entry.edits);
    if (!parsed.success) throw new ValidationError(`“${entry.edits.title || c.title}”: ${parsed.error.issues[0]?.message ?? "check the details"}`);
  }
  const added: ItemView[] = [];
  for (const entry of list) added.push(await approveCandidate(entry, ctx));
  return added;
}

/**
 * "This email is about an item I already have": adds the email link and snippet to the item.
 * The item keeps its own date, unless it has none (then it takes the email's).
 */
export async function mergeCandidate(input: { id: string; itemId: string }, ctx: ServiceContext): Promise<ItemView> {
  const c = await getPending(input.id);
  const target = await getItem(input.itemId, ctx);
  const { url, notes } = await provenance(c);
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

// ---------------------------------------------------------------------------
// "Add to Orbit" from All mail
// ---------------------------------------------------------------------------

/** The add form's starting values: the date waiting in Suggestions for this email, if any. */
export type EmailDraft = Required<Omit<EmailItemInput, "areaId">> & { areaId: string | null; fromSuggestion: boolean };

async function getEmail(messageId: string) {
  const [row] = await db().select().from(emails).where(eq(emails.gmailMessageId, messageId));
  if (!row) throw new NotFoundError("That email isn't in Orbit any more");
  return row;
}

type DraftSource = Pick<CandidateRow, "title" | "type" | "dueAt" | "startAt" | "endAt" | "allDay"> & { areaId: string | null };
function toDraft(c: DraftSource, fromSuggestion: boolean): EmailDraft {
  const when = at(c);
  const local = when ? localParts(when) : null;
  return {
    title: c.title,
    type: c.type,
    date: local?.date ?? "",
    time: c.allDay || !local ? "" : local.time,
    endTime: c.endAt && !c.allDay ? localParts(c.endAt).time : "",
    areaId: c.areaId,
    priority: 2,
    fromSuggestion,
  };
}

/**
 * The add form's cards: one per date in the email — the ones waiting in Suggestions plus any
 * others the extractor finds reading the whole email now (user, 2026-12-08). An email with
 * no date gives one card titled with its subject.
 */
export async function emailDraft(messageId: string, ctx: Pick<ServiceContext, "now"> = { now: new Date() }): Promise<EmailDraft[]> {
  const email = await getEmail(messageId);
  const waiting = await db()
    .select()
    .from(candidates)
    .where(and(eq(candidates.gmailMessageId, messageId), eq(candidates.status, "pending")))
    .orderBy(asc(sql`coalesce(${candidates.dueAt}, ${candidates.startAt})`));
  const drafts = waiting.map((c) => toDraft({ ...c, areaId: c.suggestedAreaId }, true));
  const areaBySlug = new Map((await listAreas()).map((a) => [a.slug, a.id]));
  const key = (d: EmailDraft) => `${d.type}|${d.date}`;
  const have = new Set(drafts.map(key));
  for (const f of await findDatesInEmail(messageId, ctx)) {
    const d = toDraft({ ...f, areaId: (f.areaSlug && areaBySlug.get(f.areaSlug)) || null }, true);
    if (have.has(key(d))) continue;
    have.add(key(d));
    drafts.push(d);
  }
  if (drafts.length === 0) {
    return [{ title: email.subject.slice(0, 300) || "(no subject)", type: "task", date: "", time: "", endTime: "", areaId: null, priority: 2, fromSuggestion: false }];
  }
  return drafts.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
}

/**
 * Creates one item per card from an email the user is reading ("Add all"; through the items
 * service, so dated ones get their calendar event and reminders). Every card is checked
 * before any is added. Suggestions waiting for the same email are marked approved, so they
 * don't stay in Suggestions too.
 */
export async function addFromEmail(input: { messageId: string; fields: readonly EmailItemInput[] }, ctx: ServiceContext): Promise<ItemView[]> {
  const email = await getEmail(input.messageId);
  if (input.fields.length === 0) throw new ValidationError("Nothing to add");
  if (input.fields.length > 20) throw new ValidationError("Add at most 20 at once");
  const valid = input.fields.map((f, i) => {
    const parsed = emailItemSchema.safeParse(f);
    if (parsed.success) return parsed.data;
    const message = parsed.error.issues[0]?.message ?? "check the details";
    throw new ValidationError(input.fields.length > 1 ? `“${f.title || `Card ${i + 1}`}”: ${message}` : message);
  });
  const account = (await getConnection("gmail"))?.googleEmail ?? null;
  const url = gmailThreadUrl(email.gmailThreadId, account);
  const from = email.fromName && email.fromName !== email.fromEmail ? `${email.fromName} <${email.fromEmail}>` : email.fromEmail;
  const added: ItemView[] = [];
  for (const fields of valid) {
    const item = await createItem(
      { ...fields, notes: `From email “${email.subject}” — ${from}`, links: [{ url, label: "Email" }] },
      { now: ctx.now, source: "gmail" },
    );
    await db().update(items).set({ sourceRef: email.gmailMessageId }).where(eq(items.id, item.id));
    added.push(await getItem(item.id, ctx));
  }
  await db()
    .update(candidates)
    .set({ status: "approved", itemId: added[0]!.id, resolvedAt: ctx.now })
    .where(and(eq(candidates.gmailMessageId, email.gmailMessageId), eq(candidates.status, "pending")));
  return added;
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
