import { z } from "zod";
import { HORIZONS } from "../horizon";
import { formatRRule, isValidRRule, WEEKDAYS } from "../recurrence";
import { instantFromLocal } from "../time";

export const ITEM_STATUSES = ["todo", "in_progress", "done", "dropped"] as const;
export const ITEM_TYPES = ["task", "event"] as const;

export const STATUS_LABELS: Record<(typeof ITEM_STATUSES)[number], string> = {
  todo: "To do",
  in_progress: "In progress",
  done: "Done",
  dropped: "Dropped",
};

const title = z.string().trim().min(1, "Give it a title").max(300, "Keep the title under 300 characters");
const tagName = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[\p{L}\p{N}_-]{1,40}$/u, "Tags are single words (letters, numbers, - or _)");
const link = z.object({
  url: z.url({ protocol: /^https?$/, error: "Links must start with http:// or https://" }),
  label: z.string().trim().max(100).optional(),
});
export const rruleSchema = z.string().max(200).refine(isValidRRule, "That repeat rule isn't supported");

/** Fields shared by create and update. Dates are real instants (UTC). */
const itemFields = {
  type: z.enum(ITEM_TYPES),
  title,
  notes: z.string().max(20_000).nullable(),
  status: z.enum(ITEM_STATUSES),
  priority: z.number().int().min(1).max(3),
  areaId: z.uuid().nullable(),
  dueAt: z.date().nullable(),
  startAt: z.date().nullable(),
  endAt: z.date().nullable(),
  allDay: z.boolean(),
  horizonPin: z.enum(HORIZONS).nullable(),
  tags: z.array(tagName).max(20),
  links: z.array(link).max(20),
};

export const createItemSchema = z.object({
  ...itemFields,
  notes: itemFields.notes.default(null),
  status: itemFields.status.default("todo"),
  priority: itemFields.priority.default(2),
  areaId: itemFields.areaId.default(null),
  dueAt: itemFields.dueAt.default(null),
  startAt: itemFields.startAt.default(null),
  endAt: itemFields.endAt.default(null),
  allDay: itemFields.allDay.default(false),
  horizonPin: itemFields.horizonPin.default(null),
  tags: itemFields.tags.default([]),
  links: itemFields.links.default([]),
  subtasks: z.array(title).max(50).default([]),
  /** Makes it a repeating series (see src/server/services/series.ts). */
  rrule: rruleSchema.nullable().default(null),
});
export type CreateItemInput = z.input<typeof createItemSchema>;

export const updateItemSchema = z.object({ id: z.uuid(), ...itemFields }).partial().required({ id: true });
export type UpdateItemInput = z.input<typeof updateItemSchema>;

export const setStatusSchema = z.object({ id: z.uuid(), status: z.enum(ITEM_STATUSES) });
export const snoozeSchema = z.object({
  id: z.uuid(),
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date").nullable().optional(),
});
export const pinHorizonSchema = z.object({ id: z.uuid(), horizon: z.enum(HORIZONS).nullable() });

const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date");
const localTime = z.string().regex(/^\d{2}:\d{2}$/, "Pick a time");
const emptyToNull = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === "" || v === undefined ? null : v), schema.nullable());

/**
 * What the edit sheet submits: dates and times as IST wall-clock strings, turned into
 * service input here so the browser never has to do timezone maths.
 */
export const itemFormSchema = z
  .object({
    id: z.uuid(),
    type: z.enum(ITEM_TYPES),
    title,
    notes: z.string().max(20_000),
    status: z.enum(ITEM_STATUSES),
    priority: z.coerce.number().int().min(1).max(3),
    areaId: emptyToNull(z.uuid()),
    horizonPin: emptyToNull(z.enum(HORIZONS)),
    date: emptyToNull(localDate),
    time: emptyToNull(localTime),
    endTime: emptyToNull(localTime),
    tags: z.string().max(500),
    links: z.array(z.object({ url: z.string().trim(), label: z.string().trim().max(100) })).max(20),
    repeatFreq: z.enum(["", "daily", "weekly", "monthly"]),
    repeatInterval: z.coerce.number().int().min(1, "Repeat at least every 1").max(365),
    repeatDays: z.array(z.enum(WEEKDAYS)),
    repeatUntil: emptyToNull(localDate),
    applyToSeries: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.type === "event" && !v.date) {
      ctx.addIssue({ code: "custom", path: ["date"], message: "An event needs a date" });
    }
    if (v.endTime && (!v.time || v.endTime < v.time)) {
      ctx.addIssue({ code: "custom", path: ["endTime"], message: "End must be after the start" });
    }
    if (v.repeatFreq && !v.date) {
      ctx.addIssue({ code: "custom", path: ["repeatFreq"], message: "A repeating item needs a date" });
    }
    for (const l of v.links) {
      if (l.url && !link.shape.url.safeParse(l.url).success) {
        ctx.addIssue({ code: "custom", path: ["links"], message: `Not a web link: ${l.url}` });
      }
    }
  })
  .transform((v): ItemFormOutput => {
    const allDay = Boolean(v.date) && !v.time;
    const at = v.date ? instantFromLocal(v.date, v.time) : null;
    const end = v.date && v.endTime ? instantFromLocal(v.date, v.endTime) : null;
    return {
      id: v.id,
      type: v.type,
      title: v.title,
      notes: v.notes.trim() ? v.notes : null,
      status: v.status,
      priority: v.priority,
      areaId: v.areaId,
      horizonPin: v.horizonPin,
      allDay,
      dueAt: v.type === "task" ? at : null,
      startAt: v.type === "event" ? at : null,
      endAt: v.type === "event" ? end : null,
      links: v.links
        .filter((l) => l.url)
        .map((l) => (l.label ? { url: l.url, label: l.label } : { url: l.url })),
      rrule: v.repeatFreq
        ? formatRRule({
            freq: v.repeatFreq,
            interval: v.repeatInterval,
            byDay: v.repeatFreq === "weekly" ? v.repeatDays : [],
            until: v.repeatUntil,
            count: null,
          })
        : null,
      applyToSeries: v.applyToSeries,
      tags: [
        ...new Set(
          v.tags
            .split(/[\s,]+/)
            .map((t) => t.replace(/^#/, "").trim().toLowerCase())
            .filter(Boolean),
        ),
      ],
    };
  });
/** Edit-sheet save: an update plus the optional repeat / apply-to-series choices. */
export type ItemFormOutput = UpdateItemInput & { rrule?: string | null; applyToSeries?: boolean };

/** The edit form's raw values: strings (empty meaning "none") and a few lists/flags. */
export type ItemFormInput = {
  id: string;
  type: (typeof ITEM_TYPES)[number];
  title: string;
  notes: string;
  status: (typeof ITEM_STATUSES)[number];
  priority: number;
  areaId: string;
  horizonPin: string;
  date: string;
  time: string;
  endTime: string;
  tags: string;
  links: { url: string; label: string }[];
  /** Only used when the item doesn't repeat yet ("" = doesn't repeat). */
  repeatFreq: "" | "daily" | "weekly" | "monthly";
  repeatInterval: number;
  repeatDays: (typeof WEEKDAYS)[number][];
  repeatUntil: string;
  applyToSeries: boolean;
};
