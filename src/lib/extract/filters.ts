import type { ParsedEmail } from "@/lib/gmail/message";

/**
 * Settings → Gmail filters. Block always wins. If any allow filter exists, only mail matching
 * one is read; with no allow filters, everything not blocked is read (Gmail's Promotions,
 * Social and Forums tabs are already skipped by the search query).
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

/** Gmail search used for scans: skip noise Gmail already classifies, and your own mail. */
export const GMAIL_SCAN_QUERY = "-category:promotions -category:social -category:forums -in:spam -in:trash -from:me";
