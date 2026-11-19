import { z } from "zod";

/** Colour tokens an area can use (`--area-<name>` in globals.css). */
export const AREA_COLORS = [
  "blue",
  "violet",
  "teal",
  "orange",
  "pink",
  "amber",
  "cyan",
  "slate",
  "green",
  "red",
] as const;

/** lucide icon names an area can use; components/area-icon.tsx maps them to components. */
export const AREA_ICON_NAMES = [
  "graduation-cap",
  "book-open",
  "flask-conical",
  "code",
  "users",
  "briefcase",
  "trophy",
  "party-popper",
  "rocket",
  "pen-tool",
  "camera",
  "music",
  "dumbbell",
  "heart",
  "wallet",
  "globe",
  "clipboard-list",
  "folder",
] as const;

/** "Clubs & Depts" → "clubs-depts" (used as the quick-add #tag). */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30);
}

const name = z.string().trim().min(1, "Give the area a name").max(40, "Keep it under 40 characters");
const slug = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9_-]{0,29}$/, "The #tag can use letters, numbers, - and _ (up to 30)");

export const createAreaSchema = z.object({
  name,
  slug: slug.optional(),
  color: z.enum(AREA_COLORS).default("blue"),
  icon: z.enum(AREA_ICON_NAMES).default("folder"),
});
export type CreateAreaInput = z.input<typeof createAreaSchema>;

export const updateAreaSchema = z.object({
  id: z.uuid(),
  name: name.optional(),
  slug: slug.optional(),
  color: z.enum(AREA_COLORS).optional(),
  icon: z.enum(AREA_ICON_NAMES).optional(),
});
export type UpdateAreaInput = z.input<typeof updateAreaSchema>;
