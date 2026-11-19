import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/server/db/schema";
import { DEFAULT_AREAS } from "@/server/db/seed-data";

/**
 * A fresh in-memory Postgres (PGlite) with all migrations applied and the default areas
 * seeded, installed as the app's `db()` so services run against real SQL.
 */
export async function createTestDb() {
  const client = new PGlite();
  const testDb = drizzle({ client, schema });
  await migrate(testDb, {
    migrationsFolder: fileURLToPath(new URL("../../src/server/db/drizzle", import.meta.url)),
  });
  await testDb.insert(schema.areas).values(DEFAULT_AREAS.map((a, i) => ({ ...a, sortOrder: i })));
  (globalThis as unknown as { __orbitDb?: unknown }).__orbitDb = testDb;
  return {
    db: testDb,
    close: async () => {
      (globalThis as unknown as { __orbitDb?: unknown }).__orbitDb = undefined;
      await client.close();
    },
  };
}
