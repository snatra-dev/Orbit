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
  await seedReviewInbox(db);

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

/**
 * A Gmail connection and a few Review-inbox suggestions, as if a scan had run. The connection
 * looks freshly scanned so the tick doesn't try to reach Gmail (the token is fake).
 */
async function seedReviewInbox(db: ReturnType<typeof drizzle<typeof schema>>) {
  const academics = (await db.select().from(schema.areas)).find((a) => a.slug === "academics");
  await db.insert(schema.googleConnections).values({
    purpose: "gmail",
    googleEmail: "e2e.inbox@example.com",
    refreshTokenEnc: "v1.fake",
    lastSyncAt: new Date(),
    gmailHistoryId: "1",
    gmailBackfillDone: true, // the tick must not try to reach Gmail with the fake token
  });
  const day = (d: number, hh: number, mm = 0) => {
    const t = new Date(Date.now() + d * 86_400_000);
    t.setUTCHours(hh - 5, mm - 30, 0, 0); // IST wall clock
    return t;
  };
  const base = { gmailThreadId: "thread-e2e", emailFrom: "Prof X <prof@pilani.bits-pilani.ac.in>", emailDate: new Date(), extractor: "heuristic" };
  // One pair per Playwright project, so desktop and phone runs each have their own.
  for (const project of ["desktop", "phone"]) {
    await db.insert(schema.candidates).values([
      {
        ...base,
        type: "event",
        title: `DBMS Quiz 2 (${project})`,
        startAt: day(7, 17, 30),
        allDay: false,
        suggestedAreaId: academics?.id ?? null,
        confidence: 0.85,
        snippet: "Quiz 2 will be held next week at 5:30 PM in F102.",
        gmailMessageId: `m-quiz-${project}`,
        emailSubject: "DBMS Quiz 2",
        dedupeKey: `e2e-quiz-${project}`,
      },
      {
        ...base,
        type: "task",
        title: `HackBITS registration (${project})`,
        dueAt: day(10, 23, 59),
        allDay: false,
        confidence: 0.7,
        snippet: "Register by the 30th, 11:59 PM on Devfolio.",
        gmailMessageId: `m-hack-${project}`,
        emailSubject: "HackBITS registrations open",
        emailFrom: "Coding Club <club@bits-pilani.ac.in>",
        dedupeKey: `e2e-hack-${project}`,
      },
      {
        ...base,
        type: "task",
        title: `Newsletter deadline (${project})`,
        dueAt: day(5, 0, 0),
        allDay: true,
        confidence: 0.4,
        snippet: "Feedback by Friday.",
        gmailMessageId: `m-news-${project}`,
        emailSubject: "Weekly newsletter",
        dedupeKey: `e2e-news-${project}`,
      },
      // Several dates from one email (Suggestions → Add all).
      ...[`m-cfp-${project}`].flatMap((id, n) => [
        {
          ...base,
          type: "task" as const,
          title: `${n ? "Paper" : "CFP"} abstract (${project})`,
          dueAt: day(12, 0, 0),
          allDay: true,
          confidence: 0.8,
          snippet: "Abstract submission: 20 Dec",
          gmailMessageId: id,
          emailSubject: n ? `Dates inside (${project})` : "Call for Papers: ISDD",
          dedupeKey: `e2e-${id}-a`,
        },
        {
          ...base,
          type: "event" as const,
          title: `${n ? "Paper" : "CFP"} seminar (${project})`,
          startAt: day(30, 0, 0),
          endAt: day(32, 0, 0),
          allDay: true,
          confidence: 0.6,
          snippet: "International Seminar (Feb 5–7)",
          gmailMessageId: id,
          emailSubject: n ? `Dates inside (${project})` : "Call for Papers: ISDD",
          dedupeKey: `e2e-${id}-b`,
        },
      ]),
    ]);
    // All mail: an unread poster with a PDF, and a read email a date was found in.
    const mail = { gmailThreadId: "thread-e2e", fromEmail: "prof@pilani.bits-pilani.ac.in" };
    await db.insert(schema.emails).values([
      {
        ...mail,
        gmailMessageId: `m-poster-${project}`,
        subject: `Cultural night (${project})`,
        fromName: "Cultural Society",
        sentAt: new Date(),
        preview: "Join us this Saturday",
        unread: true,
        attachments: [{ name: "Schedule.pdf", type: "application/pdf" }],
        pictures: 1,
        mostlyPicture: true,
      },
      {
        ...mail,
        gmailMessageId: `m-news-${project}`,
        subject: `Weekly newsletter (${project})`,
        fromName: "Prof X",
        sentAt: new Date(Date.now() - 3_600_000),
        preview: "Feedback by Friday",
        unread: false,
      },
      {
        ...mail,
        gmailMessageId: `m-quiz-${project}`,
        subject: "DBMS Quiz 2",
        fromName: "Prof X",
        sentAt: new Date(Date.now() - 7_200_000),
        preview: "Quiz 2 will be held next week",
        unread: false,
      },
      {
        ...mail,
        gmailMessageId: `m-unstop-${project}`,
        fromEmail: "noreply@unstop.news",
        subject: `Trending opportunities (${project})`,
        fromName: "Team Unstop",
        sentAt: new Date(Date.now() - 10_800_000),
        preview: "Apply now",
        unread: false,
      },
    ]);
  }
}
