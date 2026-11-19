import { z } from "zod";
import { HORIZONS } from "../horizon";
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
const link = z.object({ url: z.url(), label: z.string().trim().max(100).optional() });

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
});
export type CreateItemInput = z.input<typeof createItemSchema>;

export const updateItemSchema = z.object({ id: z.uuid(), ...itemFields }).partial().required({ id: true });
export type UpdateItemInput = z.input<typeof updateItemSchema>;

export const setStatusSchema = z.object({ id: z.uuid(), status: z.enum(ITEM_STATUSES) });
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
  })
  .superRefine((v, ctx) => {
    if (v.type === "event" && !v.date) {
      ctx.addIssue({ code: "custom", path: ["date"], message: "An event needs a date" });
    }
    if (v.endTime && (!v.time || v.endTime < v.time)) {
      ctx.addIssue({ code: "custom", path: ["endTime"], message: "End must be after the start" });
    }
  })
  .transform((v): UpdateItemInput => {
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
/** The edit form's raw values: everything a string, empty meaning "none". */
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
};
