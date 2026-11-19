import * as chrono from "chrono-node";
import { firstOccurrence, formatRRule, type Recurrence, type Weekday } from "../recurrence";
import {
  addLocalDays,
  daysBetween,
  instantFromLocal,
  localDateOf,
  localParts,
  startOfLocalDate,
} from "../time";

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
  /** Repeat rule (RRULE subset, see src/lib/recurrence.ts) when the text says "every …". */
  rrule: string | null;
};

const WEEKDAY_WORDS: [RegExp, Weekday][] = [
  [/^mon(day)?s?$/i, "MO"],
  [/^tue(s|sday)?s?$/i, "TU"],
  [/^wed(nesday)?s?$/i, "WE"],
  [/^thu(r|rs|rsday)?s?$/i, "TH"],
  [/^fri(day)?s?$/i, "FR"],
  [/^sat(urday)?s?$/i, "SA"],
  [/^sun(day)?s?$/i, "SU"],
];
const WD =
  "(?:mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)s?";
const REPEAT_PATTERNS: { re: RegExp; build: (m: RegExpExecArray) => Recurrence }[] = [
  {
    re: new RegExp(`(^|\\s)every\\s+(${WD}(?:\\s*(?:,|and|&)\\s*${WD})*)(?=\\s|$)`, "i"),
    build: (m) => ({
      freq: "weekly",
      interval: 1,
      byDay: m[2]!
        .split(/\s*(?:,|and|&)\s*/i)
        .map((w) => WEEKDAY_WORDS.find(([re]) => re.test(w.trim()))?.[1])
        .filter((d): d is Weekday => Boolean(d)),
      until: null,
      count: null,
    }),
  },
  {
    re: /(^|\s)every\s+weekday(?=\s|$)/i,
    build: () => ({ freq: "weekly", interval: 1, byDay: ["MO", "TU", "WE", "TH", "FR"], until: null, count: null }),
  },
  {
    re: /(^|\s)every\s+(other|\d+)\s+(day|week|month)s?(?=\s|$)/i,
    build: (m) => ({
      freq: ({ day: "daily", week: "weekly", month: "monthly" } as const)[
        m[3]!.toLowerCase() as "day" | "week" | "month"
      ],
      interval: m[2]!.toLowerCase() === "other" ? 2 : Math.min(365, Math.max(1, Number(m[2]))),
      byDay: [],
      until: null,
      count: null,
    }),
  },
  {
    re: /(^|\s)(?:every\s+(day|week|month)|(daily|weekly|monthly))(?=\s|$)/i,
    build: (m) => {
      const word = (m[2] ?? m[3])!.toLowerCase();
      const freq = ({ day: "daily", daily: "daily", week: "weekly", weekly: "weekly", month: "monthly", monthly: "monthly" } as const)[
        word as "day"
      ];
      return { freq, interval: 1, byDay: [], until: null, count: null };
    },
  },
];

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

  // Repeats come out before chrono sees the text, so "every monday" isn't read as one date.
  let repeat: Recurrence | null = null;
  for (const { re, build } of REPEAT_PATTERNS) {
    const m = re.exec(text);
    if (!m) continue;
    repeat = build(m);
    text = `${text.slice(0, m.index)}${m[1] ?? ""} ${text.slice(m.index + m[0].length)}`;
    break;
  }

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
    rrule: null,
  };

  // chrono reads "from 1 dec" as a time range starting at 1 o'clock; drop the "from".
  text = text.replace(/\bfrom\s+(?=\d{1,2}(?:st|nd|rd|th)?\s+[a-z]{3})/i, "");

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

  if (repeat) {
    applyRepeat(result, repeat, match, options.now);
    result.rrule = formatRRule(repeat);
  }

  result.title = text
    .replace(/\s+/g, " ")
    .replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/g, "")
    .trim();
  return result;
}

/**
 * A repeat needs a first date. Without one, it starts today (or, for "every mon/wed",
 * on the next of those days). A bare time ("every mon 2pm") keeps its time but moves to
 * that first day; an explicit date ("every week from 1 dec") wins.
 */
function applyRepeat(
  result: ParsedQuickAdd,
  repeat: Recurrence,
  match: chrono.ParsedResult | undefined,
  now: Date,
) {
  const today = localDateOf(now);
  const explicitDay = match && (match.start.isCertain("day") || match.start.isCertain("weekday"));
  if (explicitDay) return;

  const target = repeat.freq === "weekly" && repeat.byDay.length ? firstOccurrence(repeat, today) ?? today : today;
  const at = result.startAt ?? result.dueAt;
  if (!at) {
    result.allDay = true;
    result.dueAt = startOfLocalDate(target);
    return;
  }
  const shift = daysBetween(localDateOf(at), target);
  const move = (d: Date | null) => {
    if (!d) return d;
    const parts = localParts(d);
    return instantFromLocal(addLocalDays(parts.date, shift), result.allDay ? null : parts.time);
  };
  result.dueAt = move(result.dueAt);
  result.startAt = move(result.startAt);
  result.endAt = move(result.endAt);
}

function componentsToLocalDate(c: chrono.ParsedComponents): string {
  const y = c.get("year");
  const m = c.get("month");
  const d = c.get("day");
  if (y == null || m == null || d == null) return localDateOf(c.date());
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
