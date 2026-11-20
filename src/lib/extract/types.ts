import type { ParsedEmail } from "@/lib/gmail/message";

/**
 * Extractors turn one email into zero or more candidate items. The heuristic one is free and
 * default; the optional AI one (Phase 7b) implements the same interface.
 */
export type ExtractedCandidate = {
  type: "task" | "event";
  title: string;
  dueAt: Date | null;
  startAt: Date | null;
  endAt: Date | null;
  allDay: boolean;
  /** Area slug the extractor thinks fits, if any. */
  areaSlug: string | null;
  /** 0–1. */
  confidence: number;
  /** The exact text the date came from. */
  snippet: string;
};

export interface Extractor {
  readonly name: "heuristic" | "llm";
  extract(email: ParsedEmail, options: { now: Date; areaSlugs: readonly string[] }): Promise<ExtractedCandidate[]>;
}
