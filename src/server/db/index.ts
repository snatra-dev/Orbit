import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "@/lib/env";
import * as schema from "./schema";

function create() {
  // `prepare: false` is required by Supabase's transaction pooler (port 6543).
  const client = postgres(env().DATABASE_URL, { prepare: false, max: env().DATABASE_POOL_MAX });
  return drizzle(client, { schema });
}

type Db = ReturnType<typeof create>;

// Reuse one client across dev hot reloads instead of leaking connections.
const globalForDb = globalThis as unknown as { __orbitDb?: Db };

export function db(): Db {
  globalForDb.__orbitDb ??= create();
  return globalForDb.__orbitDb;
}

export { schema };
