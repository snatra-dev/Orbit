import "server-only";
import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { APP_NAME, APP_TIMEZONE } from "@/lib/config";
import { env } from "@/lib/env";
import { anchorDate, HORIZONS } from "@/lib/horizon";
import { resolveRepeat, resolveWhen } from "@/lib/mcp/when";
import type { CandidateEditInput } from "@/lib/validation/candidates";
import { describeRecurrence, parseRRule } from "@/lib/recurrence";
import { addLocalDays, daysBetween, localDateOf, localParts } from "@/lib/time";
import { NotFoundError, ValidationError } from "../errors";
import { listAreas } from "../services/areas";
import type { ServiceContext } from "../services/context";
import {
  createItem,
  deleteItem,
  getItem,
  isOverdue,
  listItems,
  listItemsInRange,
  setStatus,
  updateItem,
  type ItemView,
} from "../services/items";
import { approveCandidate, listCandidates, mergeCandidate, rejectCandidate } from "../services/candidates";
import { getItemReminders, setItemReminders } from "../services/reminders";

/**
 * The MCP tools: thin adapters over the same services the UI uses, so anything Claude adds
 * gets its calendar event and reminders exactly like a manual add (source = "claude").
 * Dates are resolved in India time (Asia/Kolkata).
 */

const ctx = (): ServiceContext => ({ now: new Date(), source: "claude" });

const PRIORITY = z.number().int().min(1).max(3).describe("1 = high, 2 = normal (default), 3 = low");
const AREA = z.string().describe("Area slug from list_areas, e.g. \"academics\". Pick the closest fit; omit if none fits.");
const WHEN_TEXT =
  'In India time. Natural language ("next Friday 5pm", "tomorrow", "27 Nov 11:59pm", "in 3 days") or ISO ("2026-11-27", "2026-11-27T17:00"). A date without a time means all day.';

// ---------------------------------------------------------------------------
// Output shaping
// ---------------------------------------------------------------------------

function fmt(at: Date, allDay: boolean): string {
  const { date, time } = localParts(at);
  return allDay ? date : `${date} ${time}`;
}

function itemUrl(id: string) {
  return `${env().BETTER_AUTH_URL.replace(/\/$/, "")}/today?item=${id}`;
}

/** The compact shape Claude sees for an item. */
function present(item: ItemView, now: Date) {
  const at = anchorDate(item);
  return {
    id: item.id,
    title: item.title,
    type: item.type,
    status: item.status,
    priority: item.priority,
    area: item.area?.slug ?? null,
    ...(item.type === "task"
      ? { due: item.dueAt ? fmt(item.dueAt, item.allDay) : null }
      : { start: item.startAt ? fmt(item.startAt, item.allDay) : null, end: item.endAt ? fmt(item.endAt, item.allDay) : null }),
    all_day: item.allDay,
    days_left: at ? daysBetween(localDateOf(now), localDateOf(at)) : null,
    overdue: isOverdue(item, now),
    horizon: item.horizon,
    tags: item.tags,
    repeats: item.repeat ? describeRecurrence(parseRRule(item.repeat)) : null,
    checklist: item.subtasks.total ? `${item.subtasks.done}/${item.subtasks.total} done` : null,
    source: item.source,
    url: itemUrl(item.id),
  };
}

const json = (value: unknown): CallToolResult => ({ content: [{ type: "text", text: JSON.stringify(value, null, 1) }] });
const fail = (message: string): CallToolResult => ({ isError: true, content: [{ type: "text", text: message }] });

/** Runs a tool body, turning the services' typed errors into readable tool errors. */
async function run(fn: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return json(await fn());
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError) return fail(error.message);
    console.error("MCP tool failed:", error);
    return fail("Something went wrong on the server. Try again.");
  }
}

async function areaId(slug: string | null | undefined): Promise<string | null | undefined> {
  if (slug === undefined) return undefined;
  if (slug === null || slug === "") return null;
  const areas = await listAreas();
  const match = areas.find((a) => a.slug === slug.toLowerCase().replace(/^#/, ""));
  if (!match) throw new ValidationError(`Unknown area "${slug}". Use one of: ${areas.map((a) => a.slug).join(", ")}`);
  return match.id;
}

function when(text: string, now: Date) {
  const w = resolveWhen(text, now);
  if (!w) throw new ValidationError(`Couldn't read "${text}" as a date. ${WHEN_TEXT}`);
  return w;
}

function repeat(text: string | undefined, now: Date) {
  if (!text) return null;
  const rule = resolveRepeat(text, now);
  if (!rule) throw new ValidationError(`Couldn't read "${text}" as a repeat, e.g. "every monday", "daily", "every 2 weeks".`);
  return rule;
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

export const SERVER_INSTRUCTIONS = `${APP_NAME} is the user's personal task, deadline and event tracker (one user, a university student in India).
- Times are India time (${APP_TIMEZONE}). Pass natural dates like "next Friday 5pm"; the server resolves them.
- Call list_areas once to see the areas (life categories) and put new items in the best-fitting one.
- Tasks have a deadline (due); events have a start and optional end. A range like "Thu 2-4pm" is an event.
- Everything added here gets a Google Calendar event and reminders automatically, exactly like items added in the app.
- Items are referred to by id; list or search first if you only know the title.`;

export function createOrbitServer(): McpServer {
  const server = new McpServer({ name: APP_NAME.toLowerCase(), version: "1.0.0" }, { instructions: SERVER_INSTRUCTIONS });

  server.registerTool(
    "list_areas",
    {
      title: "List areas",
      description: "The user's areas (life categories like Academics, Internships, Clubs). Use the slug in other tools.",
      annotations: { readOnlyHint: true },
    },
    async () => run(async () => (await listAreas()).map((a) => ({ slug: a.slug, name: a.name }))),
  );

  server.registerTool(
    "add_task",
    {
      title: "Add a task",
      description:
        'Add a task with an optional deadline. Example: {"title": "DBMS assignment 3", "due": "next Friday 11:59pm", "area": "academics", "priority": 1}. Use add_event for things with a start time and duration (classes, meetings).',
      inputSchema: z.object({
        title: z.string().min(1).max(300),
        due: z.string().optional().describe(`Deadline. ${WHEN_TEXT}`),
        area: AREA.optional(),
        priority: PRIORITY.optional(),
        notes: z.string().max(20_000).optional().describe("Markdown notes"),
        tags: z.array(z.string()).max(20).optional().describe("Single words, without #"),
        checklist: z.array(z.string().min(1).max(300)).max(50).optional().describe("Steps, in order"),
        links: z.array(z.url()).max(20).optional(),
        repeat: z.string().optional().describe('e.g. "every monday", "daily", "every 2 weeks", "every weekday"'),
      }),
    },
    async (args) =>
      run(async () => {
        const c = ctx();
        const due = args.due ? when(args.due, c.now) : null;
        const item = await createItem(
          {
            type: "task",
            title: args.title,
            dueAt: due?.start ?? null,
            allDay: due?.allDay ?? false,
            areaId: (await areaId(args.area)) ?? null,
            priority: args.priority ?? 2,
            notes: args.notes ?? null,
            tags: (args.tags ?? []).map((t) => t.replace(/^#/, "").toLowerCase()),
            subtasks: args.checklist ?? [],
            links: (args.links ?? []).map((url) => ({ url })),
            rrule: repeat(args.repeat, c.now),
          },
          c,
        );
        return { added: present(item, c.now) };
      }),
  );

  server.registerTool(
    "add_event",
    {
      title: "Add an event",
      description:
        'Add an event (class, meeting, exam, fest). Example: {"title": "OS mid-sem", "start": "3 Dec 10am", "end": "3 Dec 12pm", "area": "academics"} or {"title": "Physics lab", "start": "every thursday 2-4pm"} with repeat. A range in start ("tomorrow 2-4pm") sets both ends.',
      inputSchema: z.object({
        title: z.string().min(1).max(300),
        start: z.string().describe(`When it starts (or a range). ${WHEN_TEXT}`),
        end: z.string().optional().describe("When it ends, if not given as a range in start"),
        area: AREA.optional(),
        priority: PRIORITY.optional(),
        notes: z.string().max(20_000).optional(),
        tags: z.array(z.string()).max(20).optional(),
        repeat: z.string().optional().describe('e.g. "every thursday", "weekly", "every weekday"'),
      }),
    },
    async (args) =>
      run(async () => {
        const c = ctx();
        const start = when(args.start, c.now);
        const end = args.end ? when(args.end, c.now).start : start.end;
        const item = await createItem(
          {
            type: "event",
            title: args.title,
            startAt: start.start,
            endAt: end,
            allDay: start.allDay,
            areaId: (await areaId(args.area)) ?? null,
            priority: args.priority ?? 2,
            notes: args.notes ?? null,
            tags: (args.tags ?? []).map((t) => t.replace(/^#/, "").toLowerCase()),
            rrule: repeat(args.repeat, c.now),
          },
          c,
        );
        return { added: present(item, c.now) };
      }),
  );

  server.registerTool(
    "list_items",
    {
      title: "List items",
      description:
        'Find tasks and events. All filters are optional and combine. Examples: {"horizon": "week"} = due this week; {"area": "internships", "status": "all"}; {"from": "today", "to": "in 14 days"}; {"query": "dbms"}.',
      inputSchema: z.object({
        status: z.enum(["open", "done", "all"]).optional().describe("open (default) = to do or in progress; done includes dropped"),
        horizon: z.enum([...HORIZONS, "none"]).optional().describe("today (incl. overdue), week, month, long, none = no date"),
        area: AREA.optional(),
        from: z.string().optional().describe("Only items dated on or after this day"),
        to: z.string().optional().describe("Only items dated on or before this day"),
        query: z.string().max(100).optional().describe("Words in the title or notes"),
        limit: z.number().int().min(1).max(200).optional().describe("Default 50"),
      }),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      run(async () => {
        const c = ctx();
        let items: ItemView[];
        if (args.from || args.to) {
          const today = localDateOf(c.now);
          const from = args.from ? localDateOf(when(args.from, c.now).start) : today;
          const to = args.to ? localDateOf(when(args.to, c.now).start) : addLocalDays(from, 365);
          items = await listItemsInRange({ from, to }, c);
          const status = args.status ?? "open";
          items = items.filter((i) =>
            status === "all" ? true : status === "open" ? i.status === "todo" || i.status === "in_progress" : i.status === "done" || i.status === "dropped",
          );
          if (args.query) {
            const q = args.query.toLowerCase();
            items = items.filter((i) => i.title.toLowerCase().includes(q) || (i.notes ?? "").toLowerCase().includes(q));
          }
        } else {
          items = await listItems({ status: args.status ?? "open", query: args.query }, c);
        }
        if (args.area) items = items.filter((i) => i.area?.slug === args.area!.toLowerCase());
        if (args.horizon) items = items.filter((i) => (args.horizon === "none" ? i.horizon === null : i.horizon === args.horizon));
        const limit = args.limit ?? 50;
        return { count: items.length, items: items.slice(0, limit).map((i) => present(i, c.now)), truncated: items.length > limit };
      }),
  );

  server.registerTool(
    "get_upcoming",
    {
      title: "What's coming up",
      description: 'Overdue tasks plus everything open in the next N days (default 7), soonest first. Good for "what do I have this week?".',
      inputSchema: z.object({ days: z.number().int().min(1).max(90).optional() }),
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      run(async () => {
        const c = ctx();
        const today = localDateOf(c.now);
        const last = addLocalDays(today, args.days ?? 7);
        const open = await listItems({ status: "open" }, c);
        const overdue = open.filter((i) => isOverdue(i, c.now));
        const upcoming = open.filter((i) => {
          const at = anchorDate(i);
          if (!at || isOverdue(i, c.now)) return false;
          const day = localDateOf(at);
          return day >= today && day <= last;
        });
        return { today, overdue: overdue.map((i) => present(i, c.now)), upcoming: upcoming.map((i) => present(i, c.now)) };
      }),
  );

  server.registerTool(
    "get_item",
    {
      title: "Get one item",
      description: "Everything about one item: notes, checklist, links, tags and its upcoming reminder dates.",
      inputSchema: z.object({ id: z.uuid() }),
      annotations: { readOnlyHint: true },
    },
    async ({ id }) =>
      run(async () => {
        const c = ctx();
        const item = await getItem(id, c);
        const reminders = await getItemReminders(id, c);
        return {
          ...present(item, c.now),
          notes: item.notes,
          checklist: item.checklist.map((s) => ({ title: s.title, done: s.done })),
          links: item.links,
          reminders: { mode: reminders.mode, next: reminders.upcoming, snoozed_until: reminders.snoozedUntil },
        };
      }),
  );

  server.registerTool(
    "update_item",
    {
      title: "Change an item",
      description:
        'Change any fields of an item; only the fields you pass change. Pass null to clear due/area/notes. Example: {"id": "…", "due": "Monday 9am", "priority": 1}. Moving a deadline restarts its reminder spacing.',
      inputSchema: z.object({
        id: z.uuid(),
        title: z.string().min(1).max(300).optional(),
        due: z.string().nullable().optional().describe(`New deadline (tasks). ${WHEN_TEXT}`),
        start: z.string().optional().describe("New start (events); a range sets the end too"),
        end: z.string().nullable().optional().describe("New end (events)"),
        area: z.string().nullable().optional().describe("Area slug, or null for none"),
        priority: PRIORITY.optional(),
        notes: z.string().max(20_000).nullable().optional(),
        status: z.enum(["todo", "in_progress", "done", "dropped"]).optional(),
        tags: z.array(z.string()).max(20).optional().describe("Replaces all tags"),
        horizon_pin: z.enum(HORIZONS).nullable().optional().describe("Pin to a horizon, or null to follow the date"),
      }),
    },
    async (args) =>
      run(async () => {
        const c = ctx();
        const current = await getItem(args.id, c);
        const patch: Parameters<typeof updateItem>[0] = { id: args.id };
        if (args.title !== undefined) patch.title = args.title;
        if (args.due !== undefined) {
          if (current.type !== "task") throw new ValidationError("This is an event; change `start` instead of `due`.");
          const d = args.due === null ? null : when(args.due, c.now);
          patch.dueAt = d?.start ?? null;
          if (d) patch.allDay = d.allDay;
        }
        if (args.start !== undefined) {
          if (current.type !== "event") throw new ValidationError("This is a task; change `due` instead of `start`.");
          const s = when(args.start, c.now);
          patch.startAt = s.start;
          patch.allDay = s.allDay;
          if (s.end) patch.endAt = s.end;
        }
        if (args.end !== undefined) patch.endAt = args.end === null ? null : when(args.end, c.now).start;
        if (args.area !== undefined) patch.areaId = await areaId(args.area);
        if (args.priority !== undefined) patch.priority = args.priority;
        if (args.notes !== undefined) patch.notes = args.notes;
        if (args.status !== undefined) patch.status = args.status;
        if (args.tags !== undefined) patch.tags = args.tags.map((t) => t.replace(/^#/, "").toLowerCase());
        if (args.horizon_pin !== undefined) patch.horizonPin = args.horizon_pin;
        return { updated: present(await updateItem(patch, c), c.now) };
      }),
  );

  server.registerTool(
    "complete_item",
    {
      title: "Mark done",
      description: "Mark a task or event done (stops its reminders). To reopen, use update_item with status \"todo\".",
      inputSchema: z.object({ id: z.uuid() }),
    },
    async ({ id }) => run(async () => ({ done: present(await setStatus({ id, status: "done" }, ctx()), new Date()) })),
  );

  server.registerTool(
    "delete_item",
    {
      title: "Delete an item",
      description: "Delete an item (and its calendar event). Prefer complete_item for finished work; only delete on request.",
      inputSchema: z.object({ id: z.uuid() }),
      annotations: { destructiveHint: true },
    },
    async ({ id }) => run(async () => ({ deleted: await deleteItem(id, ctx()) })),
  );

  server.registerTool(
    "set_reminders",
    {
      title: "Set an item's reminders",
      description:
        'Reminders arrive once a day. mode "auto" = spaced by time left (default), "custom" = on the given days before the deadline (plus the day itself), "daily_from" = every day from N days before, "off". Example: {"id": "…", "mode": "custom", "days_before": [7, 3, 1]}. Returns the next reminder dates.',
      inputSchema: z.object({
        id: z.uuid(),
        mode: z.enum(["auto", "custom", "daily_from", "off"]),
        days_before: z.array(z.number().int().min(0).max(365)).max(30).optional().describe("For custom"),
        from_days_before: z.number().int().min(0).max(60).optional().describe("For daily_from"),
      }),
    },
    async (args) =>
      run(async () => {
        const c = ctx();
        const input =
          args.mode === "custom"
            ? { id: args.id, mode: args.mode, daysBefore: args.days_before ?? [] }
            : args.mode === "daily_from"
              ? { id: args.id, mode: args.mode, daysBefore: args.from_days_before ?? 3 }
              : { id: args.id, mode: args.mode };
        const result = await setItemReminders(input, c);
        return { mode: result.mode, next_reminders: result.upcoming };
      }),
  );

  // ---------------------------------------------------------------------------
  // Review inbox (dates found in Gmail; nothing is added until approved)
  // ---------------------------------------------------------------------------

  server.registerTool(
    "get_review_inbox",
    {
      title: "Review inbox",
      description:
        "Dates found in the user's email that are waiting for approval: title, date, where it came from (sender, subject, the exact sentence) and a likely duplicate if one exists. Show these to the user and let them decide; don't approve without asking.",
      annotations: { readOnlyHint: true },
    },
    async () =>
      run(async () => {
        const pending = await listCandidates("pending");
        return {
          count: pending.length,
          candidates: pending.map((c) => ({
            id: c.id,
            title: c.title,
            type: c.type,
            ...(c.type === "task"
              ? { due: c.dueAt ? fmt(c.dueAt, c.allDay) : null }
              : { start: c.startAt ? fmt(c.startAt, c.allDay) : null, end: c.endAt ? fmt(c.endAt, c.allDay) : null }),
            suggested_area: c.suggestedArea?.slug ?? null,
            confidence: c.confidence,
            snippet: c.snippet,
            email: { from: c.emailFrom, subject: c.emailSubject, url: c.gmailUrl },
            likely_duplicate_of: c.duplicateOf ? { id: c.duplicateOf.id, title: c.duplicateOf.title } : null,
          })),
        };
      }),
  );

  server.registerTool(
    "approve_candidate",
    {
      title: "Approve a suggestion",
      description:
        'Add a Review-inbox suggestion to the tracker (with its calendar event and reminders), as-is or corrected. Example: {"id": "…"} or {"id": "…", "title": "OS quiz 2", "when": "27 Nov 5:30pm", "area": "academics"}. Only after the user agrees.',
      inputSchema: z.object({
        id: z.uuid(),
        title: z.string().min(1).max(300).optional(),
        type: z.enum(["task", "event"]).optional().describe("task = deadline, event = has a start time"),
        when: z.string().optional().describe(`Corrected date/time. ${WHEN_TEXT}`),
        area: z.string().nullable().optional().describe("Area slug, or null for none"),
        priority: PRIORITY.optional(),
      }),
    },
    async (args) =>
      run(async () => {
        const c = ctx();
        const hasEdits = args.title !== undefined || args.type !== undefined || args.when !== undefined || args.area !== undefined || args.priority !== undefined;
        let edits: CandidateEditInput | undefined;
        if (hasEdits) {
          const [current] = (await listCandidates("pending")).filter((x) => x.id === args.id);
          if (!current) throw new NotFoundError("That suggestion isn't waiting in the inbox");
          const w = args.when ? when(args.when, c.now) : null;
          const start = w?.start ?? current.dueAt ?? current.startAt;
          if (!start) throw new ValidationError("Give a date with `when`");
          const allDay = w ? w.allDay : current.allDay;
          const parts = localParts(start);
          const end = w?.end ?? (w ? null : current.endAt);
          edits = {
            title: args.title ?? current.title,
            type: args.type ?? current.type,
            date: parts.date,
            time: allDay ? "" : parts.time,
            endTime: end && !allDay ? localParts(end).time : "",
            areaId: args.area === undefined ? current.suggestedAreaId : ((await areaId(args.area)) ?? null),
            priority: args.priority ?? 2,
          };
        }
        const item = await approveCandidate({ id: args.id, edits }, c);
        return { added: present(item, c.now) };
      }),
  );

  server.registerTool(
    "merge_candidate",
    {
      title: "Merge a suggestion into an item",
      description: "The suggestion is about an item the user already has (often its likely_duplicate_of): attach the email to that item instead of adding a new one.",
      inputSchema: z.object({ id: z.uuid(), item_id: z.uuid() }),
    },
    async ({ id, item_id }) => run(async () => ({ merged_into: present(await mergeCandidate({ id, itemId: item_id }, ctx()), new Date()) })),
  );

  server.registerTool(
    "reject_candidate",
    {
      title: "Dismiss a suggestion",
      description: "Remove a suggestion from the Review inbox without adding anything (it can be restored in the app).",
      inputSchema: z.object({ id: z.uuid() }),
    },
    async ({ id }) => run(async () => ({ dismissed: await rejectCandidate(id, ctx()) })),
  );

  return server;
}
