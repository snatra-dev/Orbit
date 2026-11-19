import * as chrono from "chrono-node";
import { localDateOf, startOfLocalDate } from "../time";

export type ParsedQuickAdd = {
  title: string;
  type: "task" | "event";
  /** Task deadline (null for events and undated tasks). */
  dueAt: Date | null;
  startAt: Date | null;
  endAt: Date | null;
  allDay: boolean;
  /** Area slug, only when it matches one of `areaSlugs`. */
  areaSlug: string | null;
  tags: string[];
  priority: 1 | 2 | 3 | null;
  /** The exact words read as a date, for the live preview. */
  dateText: string | null;
};

const IST_OFFSET_MINUTES = 330;

// Day-first (12/11 = 12 November), as written in India.
const parser = chrono.en.GB;

const HASH_TOKEN = /(^|\s)#([\p{L}\p{N}_-]+)/gu;
const PRIORITY_TOKEN = /(^|\s)(?:p|!)([1-3])(?=\s|$)/i;
/** Words that only introduce the date ("due fri", "by tomorrow") and shouldn't stay in the title. */
const DATE_LEAD_IN = /\s*(?:\b(?:due|by|on|at|before|until|till|deadline|from)\b[\s:]*)+$/i;

/**
 * Parses quick-add text such as `DBMS assignment due fri 11:59pm #academics p1`.
 *
 * - `#slug` sets the area when it matches a known area slug; any other `#word` is a tag.
 * - `p1`–`p3` (or `!1`–`!3`) sets the priority.
 * - The first date/time phrase (chrono-node, resolved in IST, always in the future) sets the date.
 *   No time given → all-day. A time range ("thu 5-7pm") makes it an event; otherwise a task.
 */
export function parseQuickAdd(
  input: string,
  options: { now: Date; areaSlugs: readonly string[] },
): ParsedQuickAdd {
  let text = ` ${input.trim()} `;

  let areaSlug: string | null = null;
  const tags: string[] = [];
  text = text.replace(HASH_TOKEN, (_match, lead: string, word: string) => {
    const slug = word.toLowerCase();
    if (!areaSlug && options.areaSlugs.includes(slug)) areaSlug = slug;
    else if (!tags.includes(slug)) tags.push(slug);
    return lead;
  });

  let priority: ParsedQuickAdd["priority"] = null;
  text = text.replace(PRIORITY_TOKEN, (_match, lead: string, level: string) => {
    priority = Number(level) as 1 | 2 | 3;
    return lead;
  });

  const result: ParsedQuickAdd = {
    title: "",
    type: "task",
    dueAt: null,
    startAt: null,
    endAt: null,
    allDay: false,
    areaSlug,
    tags,
    priority,
    dateText: null,
  };

  const [match] = parser.parse(
    text,
    { instant: options.now, timezone: IST_OFFSET_MINUTES },
    { forwardDate: true },
  );

  if (match) {
    result.dateText = match.text;
    const before = text.slice(0, match.index).replace(DATE_LEAD_IN, " ");
    const after = text.slice(match.index + match.text.length);
    text = `${before} ${after}`;

    const hasTime = match.start.isCertain("hour");
    if (hasTime) {
      const start = match.start.date();
      if (match.end) {
        result.type = "event";
        result.startAt = start;
        result.endAt = match.end.date();
      } else {
        result.dueAt = start;
      }
    } else {
      // All-day: keep the calendar day chrono found and store midnight IST of it.
      const day = startOfLocalDate(componentsToLocalDate(match.start));
      result.allDay = true;
      if (match.end) {
        result.type = "event";
        result.startAt = day;
        result.endAt = startOfLocalDate(componentsToLocalDate(match.end));
      } else {
        result.dueAt = day;
      }
    }
  }

  result.title = text
    .replace(/\s+/g, " ")
    .replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/g, "")
    .trim();
  return result;
}

function componentsToLocalDate(c: chrono.ParsedComponents): string {
  const y = c.get("year");
  const m = c.get("month");
  const d = c.get("day");
  if (y == null || m == null || d == null) return localDateOf(c.date());
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
