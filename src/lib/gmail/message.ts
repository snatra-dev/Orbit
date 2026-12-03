/**
 * Turns a Gmail API message (`users.messages.get`, format=full) into plain fields Orbit
 * needs: subject, sender, date and readable text. Pure, so it's tested with fixtures.
 */

export type GmailPart = {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; size?: number; attachmentId?: string };
  parts?: GmailPart[];
};

export type GmailMessage = {
  id: string;
  threadId: string;
  internalDate?: string;
  snippet?: string;
  labelIds?: string[];
  payload?: GmailPart;
};

export type ParsedEmail = {
  id: string;
  threadId: string;
  subject: string;
  /** Display form, e.g. `Coding Club <club@bits-pilani.ac.in>`. */
  from: string;
  /** Lower-case address only. */
  fromEmail: string;
  date: Date;
  /** Plain text of the body (HTML converted), capped. */
  text: string;
};

const MAX_TEXT = 20_000;

function header(part: GmailPart | undefined, name: string): string {
  return part?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";
}

function decode(data: string | undefined): string {
  if (!data) return "";
  return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

/** First body of this MIME type, depth-first, ignoring attachments. */
function findBody(part: GmailPart | undefined, mime: string): string | null {
  if (!part) return null;
  if (part.mimeType === mime && !part.filename && part.body?.data) return decode(part.body.data);
  for (const child of part.parts ?? []) {
    const found = findBody(child, mime);
    if (found !== null) return found;
  }
  return null;
}

const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|table)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#?\w+);/g, (m, e: string) => ENTITIES[e.toLowerCase()] ?? (e.startsWith("#") ? String.fromCharCode(Number(e.slice(1))) : m))
    .replace(/[ \t ]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

/** Drops quoted replies ("On … wrote:", lines starting with ">") so old dates don't resurface. */
function stripQuoted(text: string): string {
  const cut = text.search(/\n(On .{5,200}wrote:|-{2,} ?Original Message ?-{2,}|From: .+\nSent: )/i);
  const kept = cut > 0 ? text.slice(0, cut) : text;
  return kept
    .split("\n")
    .filter((l) => !l.trimStart().startsWith(">"))
    .join("\n");
}

/**
 * `keepQuoted` keeps earlier messages quoted in a reply: the date extractor drops them (old
 * dates), but "Show full email" shows the email as it was sent.
 */
export function parseGmailMessage(message: GmailMessage, options: { keepQuoted?: boolean } = {}): ParsedEmail {
  const p = message.payload;
  const from = header(p, "From");
  const fromEmail = (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase();
  const plain = findBody(p, "text/plain");
  const html = plain === null ? findBody(p, "text/html") : null;
  const body = plain ?? (html !== null ? htmlToText(html) : (message.snippet ?? ""));
  const dateHeader = header(p, "Date");
  const date = message.internalDate
    ? new Date(Number(message.internalDate))
    : dateHeader
      ? new Date(dateHeader)
      : new Date(0);
  return {
    id: message.id,
    threadId: message.threadId,
    subject: header(p, "Subject").trim() || "(no subject)",
    from: from.trim(),
    fromEmail,
    date,
    text: (options.keepQuoted ? body.replace(/\r\n/g, "\n").trim() : stripQuoted(body.replace(/\r\n/g, "\n"))).slice(0, MAX_TEXT),
  };
}

/** For the All mail list: what the row shows, and what Orbit can't show (files, pictures). */
export type EmailSummary = {
  fromName: string;
  preview: string;
  unread: boolean;
  attachments: { name: string; type: string }[];
  pictures: number;
  mostlyPicture: boolean;
};

/** An email with at most this much text next to its pictures is "mostly a picture" (a poster). */
const POSTER_TEXT_CHARS = 150;

/** Linked pictures in HTML, without 1×1 tracking pixels. */
function linkedPictures(html: string): number {
  return (html.match(/<img\b[^>]*>/gi) ?? []).filter(
    (tag) => /\bsrc\s*=\s*["']?https?:/i.test(tag) && !/\b(width|height)\s*=\s*["']?[01]["'\s>/]/i.test(tag),
  ).length;
}

export function summariseGmailMessage(message: GmailMessage): EmailSummary {
  const attachments: EmailSummary["attachments"] = [];
  let pictures = 0;
  const walk = (part: GmailPart | undefined) => {
    if (!part) return;
    if (part.filename) {
      const inline = Boolean(header(part, "Content-ID")) || /^inline/i.test(header(part, "Content-Disposition"));
      if (part.mimeType?.startsWith("image/") && inline) pictures++;
      else attachments.push({ name: part.filename, type: part.mimeType ?? "application/octet-stream" });
    }
    part.parts?.forEach(walk);
  };
  walk(message.payload);
  const html = findBody(message.payload, "text/html");
  if (html) pictures += linkedPictures(html);

  const from = header(message.payload, "From").trim();
  const name = /^"?([^"<]*?)"?\s*</.exec(from)?.[1]?.trim();
  const text = parseGmailMessage(message).text.replace(/\s+/g, " ").trim();
  return {
    fromName: name || (/<([^>]+)>/.exec(from)?.[1] ?? from),
    preview: htmlToText(message.snippet ?? ""),
    unread: (message.labelIds ?? []).includes("UNREAD"),
    attachments,
    pictures,
    mostlyPicture: (pictures > 0 || attachments.some((a) => a.type.startsWith("image/"))) && text.length <= POSTER_TEXT_CHARS,
  };
}

/** The subject without "Fwd:" / "Re:" prefixes and quotes, for a Gmail `subject:` search. */
export function searchableSubject(subject: string): string {
  return subject.replace(/^\s*((fwd?|fw|re)\s*:\s*)+/i, "").replace(/"/g, " ").replace(/\s+/g, " ").trim();
}

/** Gmail in the browser, signed in as `accountEmail` (its account chooser otherwise). */
export function gmailHome(accountEmail?: string | null): string {
  return `https://mail.google.com/mail/${accountEmail ? `?authuser=${encodeURIComponent(accountEmail)}` : ""}`;
}

/**
 * Opens one email in Gmail: a search for its RFC 822 Message-ID header, the one link form
 * Gmail reliably honours (an API message/thread id in `#all/<id>` often just shows the inbox).
 */
export function gmailMessageIdUrl(rfc822MessageId: string, accountEmail?: string | null): string {
  const id = rfc822MessageId.trim().replace(/^<|>$/g, "");
  return `${gmailHome(accountEmail)}#search/${encodeURIComponent(`rfc822msgid:${id}`)}`;
}

/** Fallback when the Message-ID can't be read: search Gmail for the subject. */
export function gmailSubjectUrl(subject: string, accountEmail?: string | null): string {
  return `${gmailHome(accountEmail)}#search/${encodeURIComponent(`subject:"${searchableSubject(subject)}"`)}`;
}

/** The Message-ID header of a Gmail API message, if it has one. */
export function rfc822MessageId(message: GmailMessage): string | null {
  return message.payload?.headers?.find((h) => h.name.toLowerCase() === "message-id")?.value?.trim() || null;
}

/**
 * Orbit's own "Open in Gmail" link. It goes through /api/gmail/open, which reads the email's
 * Message-ID from Gmail and redirects to `gmailMessageIdUrl`. Absolute, so it can be saved
 * in an item's links.
 */
export function orbitGmailLink(appUrl: string, target: { message: string } | { suggestion: string }): string {
  const q = "message" in target ? `m=${encodeURIComponent(target.message)}` : `s=${encodeURIComponent(target.suggestion)}`;
  return `${appUrl.replace(/\/$/, "")}/api/gmail/open?${q}`;
}
