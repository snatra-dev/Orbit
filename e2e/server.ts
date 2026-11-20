/**
 * Playwright's web server: an in-memory Postgres with the real migrations, the default
 * areas, a signed-in test user, and `next dev` pointed at it. Started by
 * playwright.config.ts; everything disappears when it stops.
 *
 *   npx tsx e2e/server.ts
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { drizzle } from "drizzle-orm/pglite";
import webpush from "web-push";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as authSchema from "../src/server/db/auth-schema";
import * as schema from "../src/server/db/schema";
import { DEFAULT_AREAS } from "../src/server/db/seed-data";
import { E2E_DB_PORT, E2E_ENV, E2E_PORT, E2E_SESSION_TOKEN, E2E_USER } from "./env";

// Playwright starts this from the project root.
const root = process.cwd();

async function main() {
  const pg = await PGlite.create();
  const db = drizzle({ client: pg, schema });
  await migrate(db, { migrationsFolder: path.join(root, "src/server/db/drizzle") });
  await db.insert(schema.areas).values(DEFAULT_AREAS.map((a, i) => ({ ...a, sortOrder: i })));
  await db.insert(schema.settings).values({ id: 1 }).onConflictDoNothing();
  const [user] = await db
    .insert(authSchema.user)
    .values({ ...E2E_USER, emailVerified: true })
    .returning({ id: authSchema.user.id });
  await db.insert(authSchema.session).values({
    userId: user!.id,
    token: E2E_SESSION_TOKEN,
    expiresAt: new Date(Date.now() + 7 * 86_400_000),
    updatedAt: new Date(),
  });

  const socket = new PGLiteSocketServer({ db: pg, port: E2E_DB_PORT, host: "127.0.0.1", maxConnections: 20 });
  await socket.start();
  console.log(`[e2e] Postgres (PGlite, in memory) on 127.0.0.1:${E2E_DB_PORT}`);

  // E2E_PROD=1 serves an existing production build (`npm run build` first), e.g. to check
  // the service worker, which only registers in production.
  const mode = process.env.E2E_PROD === "1" ? "start" : "dev";
  const vapid = webpush.generateVAPIDKeys();
  const next = spawn("npx", ["next", mode, "-p", String(E2E_PORT)], {
    cwd: root,
    env: {
      ...process.env,
      ...E2E_ENV,
      // Fresh push keys each run (never committed): Settings shows the notification controls.
      NEXT_PUBLIC_VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      VAPID_SUBJECT: "mailto:e2e@example.com",
      NEXT_TELEMETRY_DISABLED: "1",
    },
    stdio: "inherit",
    shell: process.platform === "win32",
  });

  const stop = async () => {
    next.kill();
    await socket.stop();
    await pg.close();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  next.on("exit", (code) => {
    void socket.stop().then(() => process.exit(code ?? 0));
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
