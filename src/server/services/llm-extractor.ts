import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { APP_TIMEZONE } from "@/lib/config";
import { env } from "@/lib/env";
import type { ExtractedCandidate } from "@/lib/extract/types";
import type { ParsedEmail } from "@/lib/gmail/message";
import { daysBetween, instantFromLocal, localDateOf, localParts, startOfLocalDate } from "@/lib/time";
import { db, schema } from "../db";
import { getSettings } from "./settings";

/**
 * Optional AI extractor (Phase 7b): Claude Haiku 5.5 reads one email and returns structured
 * candidates. Off unless GMAIL_LLM_EXTRACTOR=1, ANTHROPIC_API_KEY is set and Settings has it
 * switched on; capped at GMAIL_LLM_DAILY_CAP emails per IST day (`llm_usage`). Whenever it
 * can't run (off, over the cap, error, refusal) the caller falls back to the heuristic one.
 */

export const LLM_MODEL = "claude-haiku-5-5";
/** Long emails are cut here to keep cost predictable; dates are nearly always near the top. */
const MAX_BODY_CHARS = 8000;

const LocalDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/)
  .describe("India time: YYYY-MM-DD for all-day, YYYY-MM-DDTHH:MM with a time");

export const LlmOutputSchema = z.object({
  candidates: z
    .array(
      z.object({
        type: z.enum(["task", "event"]).describe("task = something due by a deadline; event = something that happens at a time"),
        title: z.string().describe("Short, specific title, e.g. 'DBMS Quiz 2' or 'HackBITS registration'"),
        start: LocalDateTime.describe("Deadline (task) or start (event), India time"),
        end: LocalDateTime.nullable().describe("Event end, or null"),
        area: z.string().nullable().describe("One of the listed area slugs, or null"),
        confidence: z.number().describe("0 to 1: how sure you are this is a real, upcoming date the reader must act on"),
        snippet: z.string().describe("The exact sentence from the email that contains the date, copied verbatim"),
      }),
    )
    .describe("At most 3. Empty if the email has no upcoming deadline or event for the reader."),
});
export type LlmOutput = z.infer<typeof LlmOutputSchema>;

/** The model call, swappable in tests (`globalThis.__orbitLlm`). Null = refused / unusable. */
export type LlmCaller = (input: { system: string; user: string }) => Promise<LlmOutput | null>;

let client: Anthropic | undefined;
const realCaller: LlmCaller = async ({ system, user }) => {
  client ??= new Anthropic({ apiKey: env().ANTHROPIC_API_KEY, maxRetries: 2, timeout: 60_000 });
  const response = await client.messages.parse({
    model: LLM_MODEL,
    max_tokens: 4000,
    system,
    messages: [{ role: "user", content: user }],
    output_config: { effort: "low", format: zodOutputFormat(LlmOutputSchema) },
  });
  // Haiku has no server-side fallback; a refusal just means "use the heuristic one".
  if (response.stop_reason === "refusal") return null;
  return response.parsed_output ?? null;
};

function caller(): LlmCaller {
  return (globalThis as { __orbitLlm?: LlmCaller }).__orbitLlm ?? realCaller;
}

/** Configured in the environment (the Settings switch is checked separately). */
export function isLlmAvailable(): boolean {
  const e = env();
  return e.GMAIL_LLM_EXTRACTOR === "1" && Boolean(e.ANTHROPIC_API_KEY);
}

/** Takes one unit of today's allowance; false when the cap is reached. */
async function takeAllowance(now: Date): Promise<boolean> {
  const cap = env().GMAIL_LLM_DAILY_CAP;
  if (cap === 0) return false;
  const day = localDateOf(now);
  await db().insert(schema.llmUsage).values({ localDate: day, emailsProcessed: 0 }).onConflictDoNothing();
  const taken = await db()
    .update(schema.llmUsage)
    .set({ emailsProcessed: sql`${schema.llmUsage.emailsProcessed} + 1` })
    .where(sql`${schema.llmUsage.localDate} = ${day} and ${schema.llmUsage.emailsProcessed} < ${cap}`)
    .returning({ n: schema.llmUsage.emailsProcessed });
  return taken.length > 0;
}

export async function llmUsageToday(now: Date): Promise<{ used: number; cap: number }> {
  const [row] = await db()
    .select({ n: schema.llmUsage.emailsProcessed })
    .from(schema.llmUsage)
    .where(sql`${schema.llmUsage.localDate} = ${localDateOf(now)}`);
  return { used: row?.n ?? 0, cap: env().GMAIL_LLM_DAILY_CAP };
}

export function buildPrompt(email: ParsedEmail, opts: { now: Date; areaSlugs: readonly string[] }) {
  const today = localParts(opts.now);
  const sent = localParts(email.date);
  const system = [
    "You find dates in a university student's email that they need to act on: deadlines (assignments, registrations, forms, fees) and events (exams, quizzes, interviews, classes, talks, meetings, fests).",
    `All times are India time (${APP_TIMEZONE}). Today is ${today.date} (${new Date(`${today.date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" })}), ${today.time}.`,
    "Rules:",
    "- Only upcoming dates (today or later) the reader would put in a calendar or to-do list. Ignore past dates, newsletters' publication dates, signatures, and dates that are just mentioned in passing.",
    "- Resolve relative dates ('this Friday', 'tomorrow', '30th') against the email's sent date.",
    "- snippet must be copied exactly from the email text, one sentence.",
    `- area must be one of: ${opts.areaSlugs.join(", ")} — or null if none fits.`,
    "- At most 3 candidates. Return an empty list when there is nothing to act on; that is often the right answer.",
  ].join("\n");
  const body = email.text.length > MAX_BODY_CHARS ? `${email.text.slice(0, MAX_BODY_CHARS)}\n[…email cut here…]` : email.text;
  const user = [`Sent: ${sent.date} ${sent.time}`, `From: ${email.from}`, `Subject: ${email.subject}`, "", body].join("\n");
  return { system, user };
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Model output → the same candidate shape the heuristic extractor produces, checked. */
export function toCandidates(output: LlmOutput, email: ParsedEmail, opts: { now: Date; areaSlugs: readonly string[] }): ExtractedCandidate[] {
  const today = localDateOf(opts.now);
  const text = norm(`${email.subject}\n${email.text}`);
  const out: ExtractedCandidate[] = [];
  for (const c of output.candidates.slice(0, 3)) {
    const [day, time] = c.start.split("T") as [string, string | undefined];
    if (day < today || daysBetween(today, day) > 365) continue; // past or absurd
    const start = time ? instantFromLocal(day, time) : startOfLocalDate(day);
    if (time && start < opts.now) continue;
    let end: Date | null = null;
    if (c.end && c.type === "event") {
      const [eDay, eTime] = c.end.split("T") as [string, string | undefined];
      end = eTime ? instantFromLocal(eDay, eTime) : startOfLocalDate(eDay);
      if (end <= start) end = null;
    }
    // A snippet that isn't actually in the email means the model paraphrased or invented: trust it less.
    const quoted = text.includes(norm(c.snippet));
    const confidence = Math.max(0.05, Math.min(0.97, c.confidence - (quoted ? 0 : 0.3)));
    const title = c.title.trim().slice(0, 200);
    if (!title) continue;
    out.push({
      type: c.type,
      title,
      dueAt: c.type === "task" ? start : null,
      startAt: c.type === "event" ? start : null,
      endAt: end,
      allDay: !time,
      areaSlug: c.area && opts.areaSlugs.includes(c.area) ? c.area : null,
      confidence: Math.round(confidence * 100) / 100,
      snippet: c.snippet.slice(0, 400),
    });
  }
  return out;
}

/**
 * Runs the AI extractor if it's configured, switched on and within today's cap.
 * Returns null whenever the heuristic extractor should be used instead.
 */
export async function extractWithLlm(email: ParsedEmail, opts: { now: Date; areaSlugs: readonly string[] }): Promise<ExtractedCandidate[] | null> {
  const fake = (globalThis as { __orbitLlm?: LlmCaller }).__orbitLlm;
  if (!fake && !isLlmAvailable()) return null;
  if (!(await getSettings()).llmExtractorEnabled) return null;
  if (!(await takeAllowance(opts.now))) return null;
  try {
    const output = await caller()(buildPrompt(email, opts));
    return output ? toCandidates(output, email, opts) : null;
  } catch (error) {
    if (error instanceof Anthropic.APIError) console.error(`AI extractor failed (${error.status}):`, error.message);
    else console.error("AI extractor failed:", error);
    return null;
  }
}
