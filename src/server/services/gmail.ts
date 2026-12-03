import "server-only";
import { and, asc, count, desc, eq, inArray, lt, notInArray, or } from "drizzle-orm";
import { heuristicExtractor } from "@/lib/extract/heuristic";
import { GMAIL_SCAN_QUERY, labelsAllowReading, shouldRead, type GmailFilter } from "@/lib/extract/filters";
import { gmailHome, gmailMessageIdUrl, gmailSubjectUrl, orbitGmailLink, parseGmailMessage, rfc822MessageId, searchableSubject, summariseGmailMessage, type GmailMessage, type ParsedEmail } from "@/lib/gmail/message";
import { env } from "@/lib/env";
import { gmailFilterSchema } from "@/lib/validation/candidates";
import { db, schema } from "../db";
import { NotFoundError, ValidationError } from "../errors";
import { GMAIL_MODIFY_SCOPE, GoogleApiError, type GmailMessageRef } from "../integrations/google";
import { listAreas } from "./areas";
import { addCandidates } from "./candidates";
import { getConnection, gmailClient, updateConnection } from "./google";
import { extractWithLlm } from "./llm-extractor";
import { getSettings } from "./settings";

/**
 * Gmail scan (read-only): new mail since the stored history cursor → filters → extractor →
 * Review inbox. The first scan looks back a week. Runs from the tick every
 * `settings.gmail_scan_hours`, and from Settings / the inbox ("Scan now").
 */

const { gmailFilters, emails } = schema;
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

/**
 * Reads each message: lists it in All mail, then (if the filters allow) runs the date finder.
 * Stops early, keeping what it read, when Google asks to slow down. Returns the oldest sent
 * time it saw (for the back-fill).
 */
async function readMessages(refs: GmailMessageRef[], result: ScanResult, ctx: { now: Date }): Promise<Date | null> {
  const gmail = gmailClient();
  const filters = await listGmailFilters();
  const areaSlugs = (await listAreas()).map((a) => a.slug);
  let oldest: Date | null = null;
  for (const ref of refs) {
    try {
      const raw = await gmail.getMessage(ref.id);
      const email = parseGmailMessage(raw);
      if (!oldest || email.date < oldest) oldest = email.date;
      if (!labelsAllowReading(raw.labelIds ?? [], email.fromEmail)) continue;
      // All mail lists every email the scan reads; the filters below only steer the date finder.
      await saveEmail(raw, email);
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
  return oldest;
}

export async function scanGmail(ctx: { now: Date }): Promise<ScanResult | null> {
  const conn = await getConnection("gmail");
  if (!conn || conn.status !== "ok") return null;

  const { refs, nextCursor, truncated } = await newMessageIds(conn.gmailHistoryId);
  const result: ScanResult = { messages: refs.length, read: 0, found: 0, truncated, stoppedEarly: false };
  await readMessages(refs, result, ctx);
  if (result.stoppedEarly) {
    // Keep the finds; leave the cursor and the last-scan time so the next tick tries again.
    await updateConnection("gmail", { lastError: "Gmail asked Orbit to slow down; the rest is read on the next scan." });
    return result;
  }
  await refreshUnread(ctx);
  await updateConnection("gmail", { lastSyncAt: ctx.now, lastError: null });
  await db().update(schema.googleConnections).set({ gmailHistoryId: nextCursor }).where(eq(schema.googleConnections.purpose, "gmail"));
  return result;
}

/** Emails the back-fill reads per tick: well under Google's ~115 reads a minute. */
export const BACKFILL_BATCH = 80;

/**
 * Fills All mail with older mail, one batch per tick (the tick runs it only when no scan ran,
 * so the two never share a minute of Google's limit). Walks back from the oldest email seen
 * until EMAIL_KEEP_DAYS, then marks itself done. Restarts when Gmail is (re)connected.
 */
export async function backfillEmails(ctx: { now: Date }): Promise<{ read: number; done: boolean } | null> {
  const conn = await getConnection("gmail");
  if (!conn || conn.status !== "ok" || conn.gmailBackfillDone) return null;
  const [oldestStored] = await db().select({ at: emails.sentAt }).from(emails).orderBy(asc(emails.sentAt)).limit(1);
  const before = conn.gmailBackfillBefore ?? oldestStored?.at ?? ctx.now;
  const since = new Date(ctx.now.getTime() - EMAIL_KEEP_DAYS * 86_400_000);
  const secs = (d: Date) => Math.floor(d.getTime() / 1000);
  const refs = await gmailClient().listMessages(`${GMAIL_SCAN_QUERY} after:${secs(since)} before:${secs(before)}`, BACKFILL_BATCH);

  const setState = (patch: { gmailBackfillBefore?: Date; gmailBackfillDone?: boolean }) =>
    db().update(schema.googleConnections).set(patch).where(eq(schema.googleConnections.purpose, "gmail"));
  if (!refs.length) {
    await setState({ gmailBackfillDone: true });
    return { read: 0, done: true };
  }
  const result: ScanResult = { messages: refs.length, read: 0, found: 0, truncated: false, stoppedEarly: false };
  const oldest = await readMessages(refs, result, ctx);
  // Slowed down: keep the cursor, so this batch is tried again (already-saved emails are just updated).
  if (!result.stoppedEarly && oldest) await setState({ gmailBackfillBefore: oldest });
  if (!result.stoppedEarly && !oldest) await setState({ gmailBackfillDone: true }); // nothing readable left
  return { read: result.read, done: false };
}

/** For the tick: scan when the configured interval has passed. */
export async function scanGmailIfDue(ctx: { now: Date }) {
  const conn = await getConnection("gmail");
  if (!conn || conn.status !== "ok") return null;
  const hours = (await getSettings()).gmailScanHours;
  if (conn.lastSyncAt && ctx.now.getTime() - conn.lastSyncAt.getTime() < hours * 3_600_000 - 5 * 60_000) return null;
  return scanGmail(ctx);
}

// ---------------------------------------------------------------------------
// All mail (every email the scan reads) and opening one
// ---------------------------------------------------------------------------

/** How long the All mail list keeps an email. */
export const EMAIL_KEEP_DAYS = 60;
/** Unread ids fetched per scan to mirror Gmail's read/unread state. */
const UNREAD_SYNC_MAX = 500;

async function saveEmail(raw: GmailMessage, email: ParsedEmail) {
  const s = summariseGmailMessage(raw);
  const values = {
    gmailThreadId: email.threadId,
    subject: email.subject,
    fromName: s.fromName,
    fromEmail: email.fromEmail,
    sentAt: email.date,
    preview: s.preview.slice(0, 300),
    unread: s.unread,
    attachments: s.attachments.slice(0, 20),
    pictures: s.pictures,
    mostlyPicture: s.mostlyPicture,
  };
  await db()
    .insert(emails)
    .values({ gmailMessageId: email.id, ...values })
    .onConflictDoUpdate({ target: emails.gmailMessageId, set: { ...values, updatedAt: new Date() } });
}

/**
 * Mirrors Gmail's read/unread onto the stored emails (so reading in Gmail shows in Orbit),
 * and forgets emails older than EMAIL_KEEP_DAYS. One list call per scan.
 */
async function refreshUnread(ctx: { now: Date }) {
  const cutoff = new Date(ctx.now.getTime() - EMAIL_KEEP_DAYS * 86_400_000);
  await db().delete(emails).where(lt(emails.sentAt, cutoff));
  const unread = await gmailClient().listMessages(`is:unread newer_than:${EMAIL_KEEP_DAYS}d`, UNREAD_SYNC_MAX);
  const ids = unread.map((m) => m.id);
  if (ids.length) await db().update(emails).set({ unread: true }).where(and(inArray(emails.gmailMessageId, ids), eq(emails.unread, false)));
  // A full page may be cut short: then don't conclude that the rest were read.
  if (ids.length < UNREAD_SYNC_MAX) {
    await db()
      .update(emails)
      .set({ unread: false })
      .where(and(eq(emails.unread, true), ids.length ? notInArray(emails.gmailMessageId, ids) : undefined));
  }
}

export type EmailRow = typeof emails.$inferSelect & { gmailUrl: string; hasSuggestion: boolean };

/** Emails per page of All mail ("Show older emails" loads the next page). */
export const EMAILS_PAGE = 100;

/**
 * All mail, newest first, one page at a time: `before` = the last row of the previous page
 * (sent time + id, so emails sent in the same second aren't skipped).
 * `hasSuggestion` = a date from it is waiting in Suggestions.
 */
export async function listEmails(opts: { limit?: number; before?: { sentAt: Date; id: string } } = {}): Promise<EmailRow[]> {
  const b = opts.before;
  const rows = await db()
    .select()
    .from(emails)
    .where(b ? or(lt(emails.sentAt, b.sentAt), and(eq(emails.sentAt, b.sentAt), lt(emails.id, b.id))) : undefined)
    .orderBy(desc(emails.sentAt), desc(emails.id))
    .limit(opts.limit ?? EMAILS_PAGE);
  const withDates = rows.length
    ? await db()
        .selectDistinct({ id: schema.candidates.gmailMessageId })
        .from(schema.candidates)
        .where(and(eq(schema.candidates.status, "pending"), inArray(schema.candidates.gmailMessageId, rows.map((r) => r.gmailMessageId))))
    : [];
  const suggested = new Set(withDates.map((r) => r.id));
  return rows.map((r) => ({ ...r, gmailUrl: orbitGmailLink(env().BETTER_AUTH_URL, { message: r.gmailMessageId }), hasSuggestion: suggested.has(r.gmailMessageId) }));
}

/** What the All mail screen gets for one email (plain JSON: dates as ISO strings). */
export type MailRow = {
  id: string;
  messageId: string;
  subject: string;
  fromName: string;
  fromEmail: string;
  sentAt: string;
  preview: string;
  unread: boolean;
  attachments: { name: string; type: string }[];
  pictures: number;
  mostlyPicture: boolean;
  gmailUrl: string;
  hasSuggestion: boolean;
};

export function toMailRow(e: EmailRow): MailRow {
  return {
    id: e.id,
    messageId: e.gmailMessageId,
    subject: e.subject,
    fromName: e.fromName,
    fromEmail: e.fromEmail,
    sentAt: e.sentAt.toISOString(),
    preview: e.preview,
    unread: e.unread,
    attachments: e.attachments,
    pictures: e.pictures,
    mostlyPicture: e.mostlyPicture,
    gmailUrl: e.gmailUrl,
    hasSuggestion: e.hasSuggestion,
  };
}

export async function countUnreadEmails(): Promise<number> {
  const [row] = await db().select({ n: count() }).from(emails).where(eq(emails.unread, true));
  return row?.n ?? 0;
}

export type FullEmail = { subject: string; from: string; date: string; text: string };

async function fetchFullEmail(messageId: string): Promise<FullEmail> {
  if (!(await getConnection("gmail"))) throw new ValidationError("Gmail isn't connected. Connect it in Settings → Gmail.");
  let message;
  try {
    message = await gmailClient().getMessage(messageId);
  } catch (error) {
    if (error instanceof GoogleApiError && error.status === 404) {
      throw new NotFoundError("Orbit couldn't find this email in your Gmail. Use Open in Gmail to search for it.");
    }
    throw error;
  }
  const email = parseGmailMessage(message, { keepQuoted: true });
  return { subject: email.subject, from: email.from, date: email.date.toISOString(), text: email.text };
}

/**
 * The email a Review-inbox suggestion came from, fetched from Gmail on demand ("Show full
 * email"). Nothing is stored: Orbit keeps only the snippet. Returned as plain text, which the
 * UI renders as text (never as HTML), so nothing in the email can run in the app.
 */
export async function getCandidateEmail(candidateId: string): Promise<FullEmail> {
  if (!(await getConnection("gmail"))) throw new ValidationError("Gmail isn't connected. Connect it in Settings → Gmail.");
  const message = await candidateMessage(candidateId);
  const email = parseGmailMessage(message, { keepQuoted: true });
  return { subject: email.subject, from: email.from, date: email.date.toISOString(), text: email.text };
}

/**
 * The Gmail message a suggestion came from. A suggestion found in a previously connected
 * Gmail (e.g. a forwarded copy) has an id this mailbox doesn't know: then the same email is
 * looked up here by subject and date, and the suggestion re-pointed to it.
 */
async function candidateMessage(candidateId: string): Promise<GmailMessage> {
  const [row] = await db()
    .select({ messageId: schema.candidates.gmailMessageId, subject: schema.candidates.emailSubject, date: schema.candidates.emailDate })
    .from(schema.candidates)
    .where(eq(schema.candidates.id, candidateId))
    .limit(1);
  if (!row) throw new NotFoundError("That suggestion no longer exists.");
  const direct = await getMessageOrNull(row.messageId);
  if (direct) return direct;
  const found = await findBySubject(row.subject, row.date);
  if (!found) throw new NotFoundError("Orbit couldn't find this email in your Gmail. Use Open in Gmail to search for it.");
  await db()
    .update(schema.candidates)
    .set({ gmailMessageId: found.id, gmailThreadId: found.threadId })
    .where(eq(schema.candidates.gmailMessageId, row.messageId));
  return found;
}

async function getMessageOrNull(id: string): Promise<GmailMessage | null> {
  try {
    return await gmailClient().getMessage(id);
  } catch (error) {
    if (error instanceof GoogleApiError && error.status === 404) return null;
    throw error;
  }
}

/**
 * Where "Open in Gmail" goes (/api/gmail/open): a Gmail search for the email's Message-ID,
 * which opens exactly that email. Falls back to a subject search, then to Gmail itself; never
 * throws for Gmail trouble, since it's only a link.
 */
export async function gmailWebUrl(target: { message: string } | { suggestion: string }): Promise<string> {
  const conn = await getConnection("gmail");
  const account = conn?.googleEmail ?? null;
  let subject: string | null = null;
  try {
    if ("suggestion" in target) {
      const [row] = await db().select({ subject: schema.candidates.emailSubject }).from(schema.candidates).where(eq(schema.candidates.id, target.suggestion));
      if (!row) throw new NotFoundError("That suggestion no longer exists.");
      subject = row.subject;
    } else {
      const [row] = await db().select({ subject: emails.subject }).from(emails).where(eq(emails.gmailMessageId, target.message));
      subject = row?.subject ?? null;
    }
    if (conn) {
      const message = "suggestion" in target ? await candidateMessage(target.suggestion) : await getMessageOrNull(target.message);
      const id = message && rfc822MessageId(message);
      if (id) return gmailMessageIdUrl(id, account);
    }
  } catch (error) {
    if (error instanceof NotFoundError && "suggestion" in target && subject === null) throw error;
    if (!(error instanceof NotFoundError || error instanceof GoogleApiError)) console.error(error);
  }
  return subject ? gmailSubjectUrl(subject, account) : gmailHome(account);
}

/** The email in this mailbox with the same subject, sent within two days of `date`. */
async function findBySubject(subject: string, date: Date): Promise<GmailMessage | null> {
  const wanted = searchableSubject(subject).toLowerCase();
  if (!wanted) return null;
  const secs = (ms: number) => Math.floor(ms / 1000);
  const day = 86_400_000;
  const refs = await gmailClient().listMessages(
    `subject:"${searchableSubject(subject)}" after:${secs(date.getTime() - 2 * day)} before:${secs(date.getTime() + 2 * day)}`,
    5,
  );
  for (const ref of refs) {
    const message = await gmailClient().getMessage(ref.id);
    const header = message.payload?.headers?.find((h) => h.name.toLowerCase() === "subject")?.value ?? "";
    if (searchableSubject(header).toLowerCase() === wanted) return message;
  }
  return null;
}

/** Can Orbit change read/unread in Gmail? Connections made before 2026-12-03 only read. */
export function canMarkRead(conn: { scopes: string[] } | null): boolean {
  return Boolean(conn?.scopes.includes(GMAIL_MODIFY_SCOPE));
}

/**
 * Read/unread for one email: in Orbit always, in Gmail when the connection allows it. Returns
 * whether Gmail was updated too.
 */
export async function setEmailUnread(messageId: string, unread: boolean): Promise<{ inGmail: boolean }> {
  const [row] = await db().update(emails).set({ unread }).where(eq(emails.gmailMessageId, messageId)).returning({ id: emails.id });
  if (!row) throw new NotFoundError("That email is no longer in the list.");
  const conn = await getConnection("gmail");
  if (!conn || conn.status !== "ok" || !canMarkRead(conn)) return { inGmail: false };
  try {
    await gmailClient().setUnread(messageId, unread);
    return { inGmail: true };
  } catch (error) {
    // Deleted in Gmail, or permission missing: Orbit's own mark still stands.
    if (error instanceof GoogleApiError && (error.status === 404 || error.status === 403)) return { inGmail: false };
    throw error;
  }
}

/** Opening an email in All mail: fetch it from Gmail and mark it read (Orbit + Gmail). */
export async function openEmail(messageId: string): Promise<FullEmail & { inGmail: boolean }> {
  const email = await fetchFullEmail(messageId);
  const [row] = await db().select({ unread: emails.unread }).from(emails).where(eq(emails.gmailMessageId, messageId)).limit(1);
  const marked = row?.unread ? await setEmailUnread(messageId, false) : { inGmail: false };
  return { ...email, inGmail: marked.inGmail };
}

/** After connecting: start from now (the first scan still looks back a week). */

export async function resetGmailCursor() {
  await db()
    .update(schema.googleConnections)
    .set({ gmailHistoryId: null, lastSyncAt: null, gmailBackfillBefore: null, gmailBackfillDone: false })
    .where(eq(schema.googleConnections.purpose, "gmail"));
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
