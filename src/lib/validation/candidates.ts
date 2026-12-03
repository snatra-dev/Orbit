import { z } from "zod";
import { instantFromLocal } from "../time";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = z.union([z.literal(""), z.string().regex(/^\d{2}:\d{2}$/)]);

const itemFields = {
  title: z.string().trim().min(1, "Give it a title").max(300),
  type: z.enum(["task", "event"]),
  /** Empty = all day. */
  time: TIME.default(""),
  /** Events only; empty = no end. */
  endTime: TIME.default(""),
  areaId: z.uuid().nullable(),
  priority: z.number().int().min(1).max(3).default(2),
};

type Fields = { title: string; type: "task" | "event"; date: string; time: string; endTime: string; areaId: string | null; priority: number };

/** Local (IST) form values → the instants items use. An empty date = an undated task. */
function toItemFields(v: Fields) {
  const at = v.date ? instantFromLocal(v.date, v.time || null) : null;
  const end = at && v.type === "event" && v.time && v.endTime ? instantFromLocal(v.date, v.endTime) : null;
  return {
    title: v.title,
    type: v.type,
    dueAt: v.type === "task" ? at : null,
    startAt: v.type === "event" ? at : null,
    endAt: at && end && end > at ? end : null,
    allDay: Boolean(at) && !v.time,
    areaId: v.areaId,
    priority: v.priority,
  };
}

/**
 * "Edit then approve" in the Review inbox: the user's corrections, as local (IST) date and
 * times from the form. Turned into the same instants items use.
 */
export const candidateEditSchema = z.object({ ...itemFields, date: z.string().regex(DATE, "Pick a date") }).transform(toItemFields);
export type CandidateEditInput = z.input<typeof candidateEditSchema>;
export type CandidateEdit = z.output<typeof candidateEditSchema>;

/**
 * "Add to Orbit" from an email in All mail: the same form, but a task may have no date
 * (it then stays in Orbit only; there's nothing to put in the calendar).
 */
export const emailItemSchema = z
  .object({ ...itemFields, date: z.union([z.literal(""), z.string().regex(DATE, "Pick a date")]).default("") })
  .refine((v) => v.type === "task" || v.date !== "", { message: "An event needs a date", path: ["date"] })
  .transform(toItemFields);
export type EmailItemInput = z.input<typeof emailItemSchema>;

export const gmailFilterSchema = z.object({
  kind: z.enum(["allow", "block"]),
  matchType: z.enum(["sender", "domain", "keyword"]),
  value: z
    .string()
    .trim()
    .toLowerCase()
    .min(2, "Too short")
    .max(200),
});
