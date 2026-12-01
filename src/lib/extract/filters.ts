import { CAMPUS_DOMAINS } from "@/lib/config";
import type { ParsedEmail } from "@/lib/gmail/message";

/**
 * Settings → Gmail filters. Block always wins. If any allow filter exists, only mail matching
 * one is read; with no allow filters, everything not blocked is read (Gmail's Promotions,
 * Social and Forums tabs are skipped before this, except for campus senders).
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

const NOISY_TABS = ["promotions", "social", "forums"] as const;
/** Gmail's labels for those tabs (history results carry labels, not the search query). */
export const NOISY_TAB_LABELS = new Set(NOISY_TABS.map((t) => `CATEGORY_${t.toUpperCase()}`));
/** Never read, whoever sent it. */
export const NEVER_READ_LABELS = new Set(["SENT", "DRAFT", "SPAM", "TRASH", "CHAT"]);

export function isCampusSender(fromEmail: string): boolean {
  const domain = fromEmail.split("@")[1]?.toLowerCase() ?? "";
  return CAMPUS_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}

/** Whether a message's Gmail labels let it be read (filters are applied separately). */
export function labelsAllowReading(labelIds: readonly string[], fromEmail: string): boolean {
  if (labelIds.some((l) => NEVER_READ_LABELS.has(l))) return false;
  return !labelIds.some((l) => NOISY_TAB_LABELS.has(l)) || isCampusSender(fromEmail);
}

/**
 * Gmail search used for scans: campus mail from any tab, everything else outside
 * Promotions/Social/Forums; never spam, trash or your own mail.
 */
export const GMAIL_SCAN_QUERY = `{${CAMPUS_DOMAINS.map((d) => `from:${d}`).join(" ")} (${NOISY_TABS.map((t) => `-category:${t}`).join(" ")})} -in:spam -in:trash -from:me`;
