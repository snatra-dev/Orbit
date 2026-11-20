import { createHash } from "node:crypto";

/**
 * Likely-duplicate detection between a candidate and existing items (or other candidates):
 * similar title words and a date within a day. Pure, tested.
 */

const STOP = new Set(
  "a an the and or of for to in on at by with from re fwd fw is are be your you our this that reminder regarding about all please kindly dear students update notice".split(
    " ",
  ),
);

export function titleWords(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 1 && !STOP.has(w)),
  );
}

/** Jaccard similarity of the title words, 0–1. */
export function titleSimilarity(a: string, b: string): number {
  const wa = titleWords(a);
  const wb = titleWords(b);
  if (wa.size === 0 || wb.size === 0) return 0;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared / (wa.size + wb.size - shared);
}

type Dated = { title: string; at: Date | null };

const DAY_MS = 86_400_000;

/** Same thing, probably: similar title, and dates within a day (or both undated). */
export function isLikelyDuplicate(a: Dated, b: Dated, threshold = 0.5): boolean {
  if (titleSimilarity(a.title, b.title) < threshold) return false;
  if (!a.at || !b.at) return !a.at && !b.at;
  return Math.abs(a.at.getTime() - b.at.getTime()) <= DAY_MS;
}

/** The best match among `pool`, or null. */
export function findLikelyDuplicate<T extends Dated>(candidate: Dated, pool: readonly T[], threshold = 0.5): T | null {
  let best: { item: T; score: number } | null = null;
  for (const item of pool) {
    if (!isLikelyDuplicate(candidate, item, threshold)) continue;
    const score = titleSimilarity(candidate.title, item.title);
    if (!best || score > best.score) best = { item, score };
  }
  return best?.item ?? null;
}

/** Stable key so re-scanning the same email never adds the same find twice. */
export function dedupeKey(messageId: string, title: string, at: Date | null): string {
  const norm = [...titleWords(title)].sort().join(" ");
  return createHash("sha256")
    .update(`${messageId}|${norm}|${at ? at.toISOString() : "none"}`)
    .digest("hex")
    .slice(0, 40);
}
