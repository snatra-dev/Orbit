# Orbit

A personal task, deadline and event tracker for one person: a fast web app you can install on
your phone and laptop, with Google Calendar sync, once-a-day reminders, a Review inbox of
dates found in your Gmail, and a connector so Claude can manage it for you.

Private by design: only the Google accounts you list can sign in, and everything runs on free
tiers (the optional AI date-finder is the only paid part).

## What it does

- **Today, List, Board, Calendar.**
  - Quick add in plain English: `DBMS assignment due fri 11:59pm #academics p1`, `Physics lab every thu 2-4pm`.
  - Areas, priorities, checklists, links and repeating items.
  - Command palette: Ctrl/⌘+K.
  - Phone gestures: swipe right to complete, left to snooze.
- **Reminders that scale with the deadline.**
  - At most once a day, at the time you choose.
  - Spaced out while a deadline is far away, then daily for the final stretch and daily while overdue.
  - Delivered as notifications on your phone and laptop, by Telegram, or by email.
  - Notifications have **Mark done** and **Snooze** buttons.
- **Google Calendar.** Every dated item gets an event in an "Orbit" calendar and follows every change. Optionally, edits made in Google Calendar come back. Your other events show greyed out in the Calendar view.
- **Gmail Review inbox.**
  - Orbit reads new mail (read-only) and finds deadlines and events, showing the exact sentence each date came from.
  - You approve, edit, merge or dismiss each one; nothing is added until you approve it.
  - A digest email lists new finds. An optional AI finder (Claude Haiku) handles unusual wording.
- **Claude connector (MCP).** Claude can list, add, change and complete items and work through your Review inbox, through the same rules as the app, so calendar events and reminders happen automatically.

## Running it locally

Needs Node.js 20+ (built on Node 26) and npm.

```bash
npm install
```

```bash
npm run dev
```

The first time, follow **[docs/SETUP.md](docs/SETUP.md)** to create the free accounts and
fill in `.env.local`: Supabase (database), Google (sign-in), and optionally Calendar/Gmail,
notifications, Telegram, Claude. Then open <http://localhost:3000>.

To look around without any accounts, `npx tsx e2e/server.ts` starts the app on
<http://localhost:3100> with a throwaway in-memory database and a test user. See
[CLAUDE.md](CLAUDE.md) → Commands for the session cookie.

## Going live

Click-by-click in **[docs/SETUP.md](docs/SETUP.md) → Phase 8 — going live**. In short:
1. Push the code to a **private** GitHub repo.
2. Import it in Vercel (free Hobby plan) and add the environment variables.
3. Add the production address to the Google redirect URIs.
4. Run the database migrations.
5. Turn on the Supabase scheduler, then connect your phone, Telegram and Claude.

### Android: make notifications arrive on time

Android may delay notifications from Chrome to save battery. Open **Settings → Apps →
Chrome → Battery** and choose **Unrestricted**. Installing Orbit as an app (Chrome menu →
**Install app**) also helps. If notifications are still late, the Telegram channel is the most
reliable backup. On iPhone, notifications only work after **Share → Add to Home Screen**.

## Connecting Claude

Settings → **Claude** shows the connector address. In Claude (web, desktop or phone):
**Customize → Connectors → Add → Add custom connector**, paste the address, **Connect**, and
**Allow** on Orbit's consent screen. Claude Code:

```bash
claude mcp add --transport http orbit https://<your-app>.vercel.app/api/mcp
```

Then `/mcp` → orbit → Authenticate. Details and troubleshooting: [docs/SETUP.md](docs/SETUP.md) → Phase 6.

## How it's built

| | |
|---|---|
| App | Next.js 16 (App Router, Server Components, server actions), TypeScript, Tailwind 4, shadcn/ui, motion |
| Data | Supabase Postgres via Drizzle ORM (server-side only; row-level security on, with no policies, as defence in depth) |
| Sign-in | Better Auth with Google + an email allowlist (checked at sign-up, in the proxy, and on every request) |
| Google | Calendar + Gmail REST APIs through a separate "Personal mode" Google project ([docs/GOOGLE_SETUP.md](docs/GOOGLE_SETUP.md)) |
| Reminders | A pure, tested schedule function; a scheduler endpoint called every 15 min by Supabase `pg_cron` (Vercel cron as backup); exactly-once delivery |
| Claude | MCP server at `/api/mcp`; Orbit is its own OAuth server (Client ID Metadata Documents, PKCE, consent screen) |

Every change, from the app, Claude, a Gmail approval or the scheduler, goes through one
service layer (`src/server/services/`), which is what keeps calendar events and reminders in
step. Details: [CLAUDE.md](CLAUDE.md) (architecture and decisions), [docs/API.md](docs/API.md)
(routes, actions, tools), [docs/SCHEMA.md](docs/SCHEMA.md), [docs/REMINDERS.md](docs/REMINDERS.md),
[PROGRESS.md](PROGRESS.md) (what's built, phase by phase).

## Security

- Only addresses in `ALLOWED_EMAILS` can sign in; removing one locks that account out at once, including from Claude.
- Every page, server action and API route checks the session and the allowlist. The schedulers, Telegram and Claude authenticate with secrets or OAuth tokens, compared in constant time.
- Google refresh tokens are encrypted (AES-256-GCM). Personal API tokens are stored only as hashes. No secret reaches the browser.
- Security headers (no framing, nosniff, HSTS, strict referrer), and rate limits on every endpoint reachable without a session.
- Disconnect Claude, Calendar or Gmail from Settings at any time. Google access can also be revoked at <https://myaccount.google.com/connections>.

## Tests

```bash
npm test
```

```bash
npm run e2e
```

Unit and service tests (Vitest, on an in-memory Postgres) cover the reminder rule, quick-add
parser, date extraction, duplicate detection, calendar sync, Gmail scans, the scheduler and
Claude's tools. Playwright tests drive the app end to end, including the full Claude OAuth
flow. Also `npm run lint`, `npm run typecheck` and `npm run build`.
