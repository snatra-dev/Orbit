import { z } from "zod";

/** Settings → Reminders. */
export const reminderSettingsSchema = z.object({
  reminderTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Pick a time like 09:00"),
  remindersCombined: z.boolean(),
  channelPush: z.boolean(),
  /** Phase 7b: the daily reminder as an email, sent through the connected Gmail. */
  channelEmail: z.boolean().default(false),
  constants: z
    .object({
      divisor: z.number().int().min(2).max(10),
      minStep: z.number().int().min(1).max(7),
      maxStep: z.number().int().min(1).max(30),
      shortTaskDays: z.number().int().min(0).max(14),
      overdueDaily: z.boolean(),
    })
    .refine((c) => c.minStep <= c.maxStep, "The smallest gap can't be bigger than the largest"),
});
export type ReminderSettingsInput = z.input<typeof reminderSettingsSchema>;

/** Per-item override, from the item sheet or the MCP `set_reminders` tool. */
export const itemRemindersSchema = z.discriminatedUnion("mode", [
  z.object({ id: z.uuid(), mode: z.literal("auto") }),
  z.object({ id: z.uuid(), mode: z.literal("off") }),
  z.object({
    id: z.uuid(),
    mode: z.literal("custom"),
    daysBefore: z
      .array(z.number().int().min(0).max(365))
      .min(1, "Pick at least one day")
      .max(30)
      .transform((days) => [...new Set(days)].sort((a, b) => b - a)),
  }),
  z.object({ id: z.uuid(), mode: z.literal("daily_from"), daysBefore: z.number().int().min(0).max(60) }),
]);
export type ItemRemindersInput = z.input<typeof itemRemindersSchema>;
