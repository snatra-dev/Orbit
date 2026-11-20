import { z } from "zod";
import { instantFromLocal } from "../time";

/**
 * "Edit then approve" in the Review inbox: the user's corrections, as local (IST) date and
 * times from the form. Turned into the same instants items use.
 */
export const candidateEditSchema = z
  .object({
    title: z.string().trim().min(1, "Give it a title").max(300),
    type: z.enum(["task", "event"]),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date"),
    /** Empty = all day. */
    time: z.union([z.literal(""), z.string().regex(/^\d{2}:\d{2}$/)]).default(""),
    /** Events only; empty = no end. */
    endTime: z.union([z.literal(""), z.string().regex(/^\d{2}:\d{2}$/)]).default(""),
    areaId: z.uuid().nullable(),
    priority: z.number().int().min(1).max(3).default(2),
  })
  .transform((v) => {
    const at = instantFromLocal(v.date, v.time || null);
    const end = v.type === "event" && v.time && v.endTime ? instantFromLocal(v.date, v.endTime) : null;
    return {
      title: v.title,
      type: v.type,
      dueAt: v.type === "task" ? at : null,
      startAt: v.type === "event" ? at : null,
      endAt: end && end > at ? end : null,
      allDay: !v.time,
      areaId: v.areaId,
      priority: v.priority,
    };
  });
export type CandidateEditInput = z.input<typeof candidateEditSchema>;
export type CandidateEdit = z.output<typeof candidateEditSchema>;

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
