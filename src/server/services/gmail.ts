import "server-only";
import { asc, eq } from "drizzle-orm";
import { heuristicExtractor } from "@/lib/extract/heuristic";
import { GMAIL_SCAN_QUERY, labelsAllowReading, shouldRead, type GmailFilter } from "@/lib/extract/filters";
import { parseGmailMessage } from "@/lib/gmail/message";
import { gmailFilterSchema } from "@/lib/validation/candidates";
import { db, schema } from "../db";
import { NotFoundError, ValidationError } from "../errors";
import { GoogleApiError, type GmailMessageRef } from "../integrations/google";
import { listAreas } from "./areas";
import { addCandidates } from "./candidates";
import { sendDigest } from "./email";
import { getConnection, gmailClient, updateConnection } from "./google";
import { extractWithLlm } from "./llm-extractor";
import { getSettings } from "./settings";

/**
 * Gmail scan (read-only): new mail since the stored history cursor → filters → extractor →
 * Review inbox. The first scan looks back a week. Runs from the tick every
 * `settings.gmail_scan_hours`, and from Settings / the inbox ("Scan now").
 */

const { gmailFilters } = schema;
const FIRST_SCAN_QUERY = `${GMAIL_SCAN_QUERY} newer_than:7d`;
const RECOVERY_QUERY = `${GMAIL_SCAN_QUERY} newer_than:3d`;
/**
 * Emails read per scan. Google allows this project roughly 115 message reads a minute
 * (measured 2026-12-02: the 119th failed with "Total Query Cost"), so stay well under it.
 * Hourly scans see far fewer; after a long gap the newest are read and older ones skipped.
 */
export const MAX_MESSAGES_PER_SCAN = 90;

/**
 * `truncated`: more mail arrived than one scan reads, so the oldest was skipped.
 * `stoppedEarly`: Google asked to slow down mid-scan; what was read is kept, the cursor
 * stays put and the next scan tries again.
 */
export type ScanResult = { messages: number; read: number; found: number; truncated: boolean; stoppedEarly: boolean };

function isRateLimited(error: unknown): boolean {
  return error instanceof GoogleApiError && (error.status === 429 || (error.status === 403 && /quota|rate limit/i.test(error.message)));
}

/** The AI extractor when it's on and within today's cap; otherwise the free heuristic one. */
async function extract(email: ReturnType<typeof parseGmailMessage>, opts: { now: Date; areaSlugs: readonly string[] }) {
  const ai = await extractWithLlm(email, opts);
  if (ai) return { found: ai, by: "llm" as const };
  return { found: await heuristicExtractor.extract(email, opts), by: heuristicExtractor.name };
}

async function newMessageIds(cursor: string | null): Promise<{ refs: GmailMessageRef[]; nextCursor: string; truncated: boolean }> {
  const gmail = gmailClient();
  if (cursor) {
    try {
      const refs: GmailMessageRef[] = [];
      let pageToken: string | undefined;
      let historyId = cursor;
      do {
        const page = await gmail.listHistory(cursor, pageToken);
        refs.push(...page.added);
        historyId = page.historyId;
        pageToken = page.nextPageToken;
      } while (pageToken && refs.length < 2000);
      const unique = [...new Map(refs.map((r) => [r.id, r])).values()];
      // History lists oldest first. A backlog bigger than one scan keeps the newest, and the
      // cursor still moves on — re-reading the same oldest batch forever would never catch up.
      return { refs: unique.slice(-MAX_MESSAGES_PER_SCAN), nextCursor: historyId, truncated: unique.length > MAX_MESSAGES_PER_SCAN };
    } catch (error) {
      // Cursor too old (Gmail keeps history for about a week): fall back to a recent search.
      if (!(error instanceof GoogleApiError && error.status === 404)) throw error;
      const profile = await gmail.getProfile();
      const refs = await gmail.listMessages(RECOVERY_QUERY, MAX_MESSAGES_PER_SCAN);
      return { refs, nextCursor: profile.historyId, truncated: false };
    }
  }
  const profile = await gmail.getProfile();
  const refs = await gmail.listMessages(FIRST_SCAN_QUERY, MAX_MESSAGES_PER_SCAN);
  return { refs, nextCursor: profile.historyId, truncated: false };
}

export async function scanGmail(ctx: { now: Date }): Promise<ScanResult | null> {
  const conn = await getConnection("gmail");
  if (!conn || conn.status !== "ok") return null;
  const gmail = gmailClient();
  const filters = await listGmailFilters();
  const areaSlugs = (await listAreas()).map((a) => a.slug);

  const { refs, nextCursor, truncated } = await newMessageIds(conn.gmailHistoryId);
  const result: ScanResult = { messages: refs.length, read: 0, found: 0, truncated, stoppedEarly: false };
  for (const ref of refs) {
    try {
      const raw = await gmail.getMessage(ref.id);
      const email = parseGmailMessage(raw);
      if (!labelsAllowReading(raw.labelIds ?? [], email.fromEmail)) continue;
      if (!shouldRead(email, filters)) continue;
      result.read++;
      const { found, by } = await extract(email, { now: ctx.now, areaSlugs });
      result.found += await addCandidates(email, found, by, ctx);
    } catch (error) {
      // A deleted message (404) or one odd email shouldn't stop the scan.
      if (error instanceof GoogleApiError && error.status === 404) continue;
      if (isRateLimited(error)) {
        result.stoppedEarly = true;
        break;
      }
      throw error;
    }
  }
  if (result.found) await sendDigest().catch((e: unknown) => console.error("Digest failed:", e));
  if (result.stoppedEarly) {
    // Keep the finds; leave the cursor and the last-scan time so the next tick tries again.
    await updateConnection("gmail", { lastError: "Gmail asked Orbit to slow down; the rest is read on the next scan." });
    return result;
  }
  await updateConnection("gmail", { lastSyncAt: ctx.now, lastError: null });
  await db().update(schema.googleConnections).set({ gmailHistoryId: nextCursor }).where(eq(schema.googleConnections.purpose, "gmail"));
  return result;
}

/** For the tick: scan when the configured interval has passed. */
export async function scanGmailIfDue(ctx: { now: Date }) {
  const conn = await getConnection("gmail");
  if (!conn || conn.status !== "ok") return null;
  const hours = (await getSettings()).gmailScanHours;
  if (conn.lastSyncAt && ctx.now.getTime() - conn.lastSyncAt.getTime() < hours * 3_600_000 - 5 * 60_000) return null;
  return scanGmail(ctx);
}

/** After connecting: start from now (the first scan still looks back a week). */
export type FullEmail = { subject: string; from: string; date: string; text: string };

/**
 * The email a Review-inbox suggestion came from, fetched from Gmail on demand ("Show full
 * email"). Nothing is stored: Orbit keeps only the snippet. Returned as plain text, which the
 * UI renders as text (never as HTML), so nothing in the email can run in the app.
 */
export async function getCandidateEmail(candidateId: string): Promise<FullEmail> {
  const [row] = await db()
    .select({ messageId: schema.candidates.gmailMessageId })
    .from(schema.candidates)
    .where(eq(schema.candidates.id, candidateId))
    .limit(1);
  if (!row) throw new NotFoundError("That suggestion no longer exists.");
  if (!(await getConnection("gmail"))) throw new ValidationError("Gmail isn't connected. Connect it in Settings → Gmail.");
  let message;
  try {
    message = await gmailClient().getMessage(row.messageId);
  } catch (error) {
    if (error instanceof GoogleApiError && error.status === 404) {
      throw new NotFoundError("This email is no longer in your Gmail — it may have been deleted.");
    }
    throw error;
  }
  const email = parseGmailMessage(message, { keepQuoted: true });
  return { subject: email.subject, from: email.from, date: email.date.toISOString(), text: email.text };
}

export async function resetGmailCursor() {
  await db().update(schema.googleConnections).set({ gmailHistoryId: null, lastSyncAt: null }).where(eq(schema.googleConnections.purpose, "gmail"));
}

// ---------------------------------------------------------------------------
// Filters (Settings → Gmail)
// ---------------------------------------------------------------------------

export async function listGmailFilters(): Promise<(GmailFilter & { id: string })[]> {
  return db()
    .select({ id: gmailFilters.id, kind: gmailFilters.kind, matchType: gmailFilters.matchType, value: gmailFilters.value })
    .from(gmailFilters)
    .orderBy(asc(gmailFilters.kind), asc(gmailFilters.matchType), asc(gmailFilters.value));
}

export async function addGmailFilter(input: unknown) {
  const parsed = gmailFilterSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0]?.message ?? "Check the filter");
  const v = parsed.data;
  if (v.matchType === "sender" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.value)) throw new ValidationError("A sender is an email address");
  if (v.matchType === "domain" && !/^@?[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v.value)) throw new ValidationError("A domain looks like bits-pilani.ac.in");
  await db()
    .insert(gmailFilters)
    .values({ ...v, value: v.matchType === "domain" ? v.value.replace(/^@/, "") : v.value })
    .onConflictDoNothing();
}

export async function removeGmailFilter(id: string) {
  const [row] = await db().delete(gmailFilters).where(eq(gmailFilters.id, id)).returning({ id: gmailFilters.id });
  if (!row) throw new NotFoundError("That filter doesn't exist");
}
