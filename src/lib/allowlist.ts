/** Pure helpers for the email allowlist. No env access here so they stay testable. */

export function parseAllowedEmails(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  for (const part of raw.split(",")) {
    const email = part.trim().toLowerCase();
    if (email) seen.add(email);
  }
  return [...seen];
}

/** Fails closed: an empty allowlist allows nobody. */
export function isAllowedEmail(
  email: string | undefined | null,
  allowed: readonly string[],
): boolean {
  if (!email) return false;
  return allowed.includes(email.trim().toLowerCase());
}
