import "server-only";
import { attachDatabasePool } from "@vercel/functions";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/lib/env";
import * as schema from "./schema";

function create() {
  // Vercel pauses an idle function instance; meanwhile Supabase's pooler drops its idle
  // connections, and a query sent on such a dead socket used to hang for good (a page that
  // loads once, then never again on reload). So:
  // - attachDatabasePool keeps the instance alive just long enough to close idle connections
  //   before it's paused (it supports `pg`, not postgres.js — hence this driver);
  // - a short idle timeout (Vercel's advice: ~5 s) and timeouts on connecting and on each
  //   query turn any remaining stall into an error page instead of an endless spinner.
  // pg sends unnamed statements, which Supabase's transaction pooler (port 6543) accepts.
  const pool = new Pool({
    connectionString: env().DATABASE_URL,
    max: env().DATABASE_POOL_MAX,
    idleTimeoutMillis: 5_000,
    connectionTimeoutMillis: 10_000,
    query_timeout: 20_000,
    keepAlive: true,
  });
  // An idle connection that fails (e.g. the pooler restarts) must not crash the process;
  // the pool discards it and opens a new one on the next query.
  pool.on("error", (error) => console.error("Database pool error:", error.message));
  attachDatabasePool(pool); // does nothing outside Vercel
  return drizzle({ client: pool, schema });
}

type Db = ReturnType<typeof create>;

// Reuse one pool across dev hot reloads instead of leaking connections.
const globalForDb = globalThis as unknown as { __orbitDb?: Db };

export function db(): Db {
  globalForDb.__orbitDb ??= create();
  return globalForDb.__orbitDb;
}

export { schema };
