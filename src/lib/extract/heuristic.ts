import * as chrono from "chrono-node";
import type { ParsedEmail } from "@/lib/gmail/message";
import { addLocalDays, daysBetween, instantFromLocal, localDateOf, localParts, startOfLocalDate } from "@/lib/time";
import type { ExtractedCandidate, Extractor } from "./types";

/**
 * The free default extractor: keyword rules + chrono-node dates (India time, day-first).
 * It looks only at sentences that contain a keyword, so a date in a signature or footer
 * isn't picked up, and keeps the sentence as the snippet to check.
 */

const IST_OFFSET_MINUTES = 330;
const MAX_PER_EMAIL = 3;
const MAX_DAYS_AHEAD = 365;

type Rule = { re: RegExp; label: string; type: "task" | "event"; strong: boolean };

/** Order matters: the first rule that matches a sentence decides its type and label. */
const RULES: Rule[] = [
  { re: /\b(last date|deadline|due (?:date|on|by)?|is due|submit(?:ted)? (?:by|before)|submission (?:deadline|closes|due)?)\b/i, label: "Deadline", type: "task", strong: true },
  { re: /\b(register(?:ed)? (?:by|before)|registrations? (?:close|closes|ends?|deadline|open till|open until)|apply (?:by|before)|applications? (?:close|closes|due))\b/i, label: "Registration", type: "task", strong: true },
  { re: /\b(fill (?:the|this|out)? ?(?:form|survey)|fee(?:s)? (?:payment|due)|pay (?:by|before))\b/i, label: "Form / payment", type: "task", strong: true },
  { re: /\b(mid[- ]?sem(?:ester)?|compre(?:hensive)?|end[- ]?sem|quiz|exam(?:ination)?|test|viva|evaluation)\b/i, label: "Exam", type: "event", strong: true },
  { re: /\b(interview|online assessment|coding round|\bOA\b|assessment)\b/i, label: "Interview / test", type: "event", strong: true },
  { re: /\b(hackathon|contest|competition|ideathon)\b/i, label: "Competition", type: "event", strong: false },
  { re: /\b(workshop|webinar|seminar|talk|session|orientation|meeting|meet|lecture|class|tutorial|lab|presentation|fest|event)\b/i, label: "Event", type: "event", strong: false },
];

/** Weak deadline words: only count when a date sits right after them ("by Friday"). */
const WEAK_DEADLINE = /\b(by|before|until|till|closes|ends)\s*$/i;

const AREA_KEYWORDS: Record<string, RegExp> = {
  academics: /\b(quiz|mid[- ]?sem|compre|end[- ]?sem|exam|assignment|lab|course|lecture|tutorial|viva|evaluation|grade|class|instructor|ic\b|syllabus)/gi,
  internships: /\b(intern(?:ship)?|placement|recruit(?:ment|ing)?|interview|online assessment|\bOA\b|ppo|resume|cv|hiring|ps-?[12]|practice school)/gi,
  hackathons: /\b(hackathon|hack|competition|contest|devfolio|unstop|ideathon|challenge)/gi,
  clubs: /\b(club|department|dept|society|association|chapter|team meeting|recruitments? for)/gi,
  events: /\b(fest|workshop|webinar|seminar|talk|concert|event|celebration|orientation)/gi,
  entrepreneurship: /\b(startup|start-up|pitch|incubat|founder|entrepreneur|investor|e-?cell)/gi,
  freelance: /\b(client|invoice|freelanc|commission|deliverable)/gi,
  admin: /\b(fee|hostel|mess|library|document|scholarship|bonafide|registration form|swd|accounts|refund)/gi,
};

export function cleanSubject(subject: string): string {
  return subject
    .replace(/^\s*((re|fw|fwd)\s*:\s*)+/i, "")
    .replace(/^\s*\[[^\]]{1,40}\]\s*/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

export function suggestArea(text: string, areaSlugs: readonly string[]): string | null {
  let best: { slug: string; score: number } | null = null;
  for (const [slug, re] of Object.entries(AREA_KEYWORDS)) {
    if (!areaSlugs.includes(slug)) continue;
    const score = text.match(re)?.length ?? 0;
    if (score > 0 && (!best || score > best.score)) best = { slug, score };
  }
  return best?.slug ?? null;
}

/** Sentences and lines, subject first. */
function segments(email: ParsedEmail): { text: string; inSubject: boolean }[] {
  const body = email.text
    .split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9•*-])/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length >= 6 && s.length <= 600);
  return [{ text: email.subject, inSubject: true }, ...body.map((text) => ({ text, inSubject: false }))];
}

function componentsDay(c: chrono.ParsedComponents): string {
  const y = c.get("year");
  const m = c.get("month");
  const d = c.get("day");
  if (y == null || m == null || d == null) return localDateOf(c.date());
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** The parts of a chrono result Orbit uses (a joined date + time is built by hand). */
type Match = Pick<chrono.ParsedResult, "index" | "text" | "start" | "end">;

function candidateFrom(
  match: Match,
  rule: Rule,
  segment: { text: string; inSubject: boolean },
  email: ParsedEmail,
  opts: { now: Date; areaSlugs: readonly string[] },
): ExtractedCandidate | null {
  const datedEnough = match.start.isCertain("day") || match.start.isCertain("weekday") || /\b(today|tomorrow|tonight)\b/i.test(match.text);
  if (!datedEnough) return null;
  const hasTime = match.start.isCertain("hour");
  let start = hasTime ? match.start.date() : startOfLocalDate(componentsDay(match.start));
  let endRaw = match.end ? (hasTime ? match.end.date() : startOfLocalDate(componentsDay(match.end))) : null;
  // Dates are read as the nearest match (an email mentioning "10 Nov" on 20 Nov means the
  // past one). A bare weekday that falls before the email is the coming one instead.
  const weekdayOnly = !match.start.isCertain("day") && match.start.isCertain("weekday");
  if (weekdayOnly && localDateOf(start) < localDateOf(email.date)) {
    const shift = (d: Date) => {
      const parts = localParts(d);
      return instantFromLocal(addLocalDays(parts.date, 7), hasTime ? parts.time : null);
    };
    start = shift(start);
    endRaw = endRaw ? shift(endRaw) : null;
  }
  // Not before the email was sent / today, and not absurdly far.
  const today = localDateOf(opts.now);
  const day = localDateOf(start);
  if (day < localDateOf(email.date) || day < today || daysBetween(today, day) > MAX_DAYS_AHEAD) return null;
  if (hasTime && start.getTime() < opts.now.getTime()) return null;

  const isRange = Boolean(match.end);
  const type: "task" | "event" = rule.type === "event" || (isRange && hasTime) ? "event" : "task";
  const end = endRaw;

  let confidence = 0.45;
  if (rule.strong) confidence += 0.25;
  if (hasTime) confidence += 0.1;
  if (segment.inSubject) confidence += 0.1;
  if (!match.start.isCertain("day")) confidence -= 0.15; // only a weekday ("on Friday")

  return {
    type,
    title: cleanSubject(email.subject),
    dueAt: type === "task" ? start : null,
    startAt: type === "event" ? start : null,
    endAt: type === "event" && end && end > start ? end : null,
    allDay: !hasTime,
    areaSlug: suggestArea(`${email.subject}\n${email.text}`, opts.areaSlugs),
    confidence: Math.round(Math.min(0.95, Math.max(0.1, confidence)) * 100) / 100,
    snippet: segment.text.slice(0, 400),
  };
}

/**
 * What the date parser reads: Gmail's plain text marks bold as `*…*` (which splits
 * "*10**:30pm*" apart), and brackets split "Saturday (28/11/2026), 10 AM" into three
 * unrelated pieces. The snippet keeps the original wording.
 */
export function forDateParsing(text: string): string {
  return text.replace(/\*+/g, "").replace(/[()[\]]/g, " ").replace(/\s+/g, " ").trim();
}

/** Text allowed between a date and the time that belongs to it: "28 Nov, 10 AM", "Fri – at 5pm". */
const DATE_TIME_GAP = /^[\s,–—-]*(?:at|from|@)?[\s,]*$/i;

/**
 * Joins a date-only match with a time-only match right next to it ("28/11/2026, 10 AM"
 * when chrono reads them separately), so the event keeps its time.
 */
function joinDateAndTime(text: string, matches: chrono.ParsedResult[], instant: Date): Match[] {
  const hasDay = (m: Match) => m.start.isCertain("day") || m.start.isCertain("weekday");
  const timeOnly = (m: Match) => m.start.isCertain("hour") && !hasDay(m);
  const out: Match[] = [];
  for (let i = 0; i < matches.length; i++) {
    const a = matches[i]!;
    const b = matches[i + 1];
    // "28 Nov – 10:30 am" comes back as a range from a day to a time: it's that day at that time.
    if (hasDay(a) && !a.start.isCertain("hour") && a.end?.isCertain("hour") && !a.end.isCertain("day") && !a.end.isCertain("weekday")) {
      const [fixed] = chrono.en.GB.parse(a.text.replace(/\s*[–—-]\s*/, " "), { instant, timezone: IST_OFFSET_MINUTES });
      if (fixed?.start.isCertain("hour")) {
        out.push({ index: a.index, text: a.text, start: fixed.start, end: fixed.end });
        continue;
      }
    }
    if (b && hasDay(a) && !a.start.isCertain("hour") && timeOnly(b) && DATE_TIME_GAP.test(text.slice(a.index + a.text.length, b.index))) {
      // Read "<date> <time>" as one phrase — chrono understands that form.
      const [joined] = chrono.en.GB.parse(`${a.text} ${b.text}`, { instant, timezone: IST_OFFSET_MINUTES });
      if (joined?.start.isCertain("hour")) {
        out.push({ index: a.index, text: text.slice(a.index, b.index + b.text.length), start: joined.start, end: joined.end });
        i++; // the time is used up
        continue;
      }
    }
    out.push(a);
  }
  return out;
}

export function extractHeuristic(email: ParsedEmail, opts: { now: Date; areaSlugs: readonly string[] }): ExtractedCandidate[] {
  const found: (ExtractedCandidate & { label: string })[] = [];
  for (const segment of segments(email)) {
    const text = forDateParsing(segment.text);
    const rule = RULES.find((r) => r.re.test(text));
    const matches = joinDateAndTime(text, chrono.en.GB.parse(text, { instant: email.date, timezone: IST_OFFSET_MINUTES }), email.date);
    for (const match of matches) {
      let r = rule;
      // "…by 5 Dec" with no stronger keyword still reads as a deadline.
      if (!r && WEAK_DEADLINE.test(text.slice(0, match.index))) {
        r = { re: WEAK_DEADLINE, label: "Deadline", type: "task", strong: false };
      }
      if (!r) continue;
      const c = candidateFrom(match, r, segment, email, opts);
      if (c) found.push({ ...c, label: r.label });
    }
  }

  // One per day and type: keep the most confident.
  const byKey = new Map<string, (typeof found)[number]>();
  for (const c of found) {
    const key = `${c.type}|${localDateOf((c.dueAt ?? c.startAt)!)}`;
    const prev = byKey.get(key);
    if (!prev || c.confidence > prev.confidence) byKey.set(key, c);
  }
  const kept = [...byKey.values()].sort((a, b) => b.confidence - a.confidence).slice(0, MAX_PER_EMAIL);
  // Several from one email: tell them apart by what kind of date each is.
  const labels = new Set(kept.map((c) => c.label));
  return kept.map(({ label, ...c }) => (kept.length > 1 && labels.size > 1 ? { ...c, title: `${c.title} — ${label}` } : c));
}

export const heuristicExtractor: Extractor = {
  name: "heuristic",
  extract: async (email, opts) => extractHeuristic(email, opts),
};
