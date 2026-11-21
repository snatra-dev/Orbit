import "server-only";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "@/lib/env";
import * as schema from "./schema";

function create() {
  // `prepare: false` is required by Supabase's transaction pooler (port 6543).
  // Serverless instances are frozen between requests; the pooler drops idle connections
  // meanwhile, and a query on a dead socket hangs. So close idle connections ourselves, recycle
  // old ones, and give up on a connect that stalls instead of waiting for the TCP timeout.
  const client = postgres(env().DATABASE_URL, {
    prepare: false,
    max: env().DATABASE_POOL_MAX,
    idle_timeout: 20,
    max_lifetime: 60 * 10,
    connect_timeout: 10,
  });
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
