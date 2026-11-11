import "server-only";
import { asc, isNull } from "drizzle-orm";
import { db, schema } from "../db";

export type Area = typeof schema.areas.$inferSelect;

/** Active (non-archived) areas in display order. */
export async function listAreas(): Promise<Area[]> {
  return db()
    .select()
    .from(schema.areas)
    .where(isNull(schema.areas.archivedAt))
    .orderBy(asc(schema.areas.sortOrder));
}
