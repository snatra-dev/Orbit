import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "../db";

const { settings } = schema;
export type Settings = typeof settings.$inferSelect;

/** The single settings row (created with defaults if the seed hasn't run). */
export async function getSettings(): Promise<Settings> {
  const [row] = await db().select().from(settings).where(eq(settings.id, 1));
  if (row) return row;
  const [created] = await db().insert(settings).values({ id: 1 }).onConflictDoNothing().returning();
  return created ?? (await db().select().from(settings).where(eq(settings.id, 1)))[0]!;
}

export async function updateSettings(
  patch: Partial<Omit<Settings, "id" | "createdAt" | "updatedAt">>,
): Promise<Settings> {
  await getSettings();
  const [row] = await db().update(settings).set(patch).where(eq(settings.id, 1)).returning();
  return row!;
}
