import { CAMPUS_DOMAINS } from "@/lib/config";
import type { ParsedEmail } from "@/lib/gmail/message";

/**
 * Settings → Gmail filters. Block always wins. If any allow filter exists, only mail matching
 * one is read; with no allow filters, everything not blocked is read.
 */
export type GmailFilter = { kind: "allow" | "block"; matchType: "sender" | "domain" | "keyword"; value: string };

function matches(f: GmailFilter, email: ParsedEmail): boolean {
  const v = f.value.trim().toLowerCase();
  if (!v) return false;
  if (f.matchType === "sender") return email.fromEmail === v;
  if (f.matchType === "domain") {
    const domain = email.fromEmail.split("@")[1] ?? "";
    const d = v.replace(/^@/, "");
    return domain === d || domain.endsWith(`.${d}`);
  }
  return `${email.subject}\n${email.text}`.toLowerCase().includes(v);
}

export function shouldRead(email: ParsedEmail, filters: readonly GmailFilter[]): boolean {
  if (filters.some((f) => f.kind === "block" && matches(f, email))) return false;
  const allows = filters.filter((f) => f.kind === "allow");
  return allows.length === 0 || allows.some((f) => matches(f, email));
}

/**
 * Never read, whoever sent it. Gmail's Promotions/Social/Forums categories *are* read
 * (2026-12-05): the BITS inbox shows one list without tabs, so skipping them hid mail the
 * user sees in Gmail (e.g. MathWorks, Unstop).
 */
export const NEVER_READ_LABELS = new Set(["SENT", "DRAFT", "SPAM", "TRASH", "CHAT"]);

export function isCampusSender(fromEmail: string): boolean {
  const domain = fromEmail.split("@")[1]?.toLowerCase() ?? "";
  return CAMPUS_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}

/** Whether a message's Gmail labels let it be read (filters are applied separately). */
export function labelsAllowReading(labelIds: readonly string[]): boolean {
  return !labelIds.some((l) => NEVER_READ_LABELS.has(l));
}

/** Gmail search used for scans: everything except spam, trash and your own mail. */
export const GMAIL_SCAN_QUERY = "-in:spam -in:trash -from:me";
