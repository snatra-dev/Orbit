# Orbit

**A personal deadline tracker that reads my college email, syncs with Google Calendar, reminds me
at the right pace, and can be driven by Claude.**

I'm a student at BITS Pilani. Deadlines reach me from everywhere: course emails, club mailers,
hackathon sites and my own calendar. Orbit pulls them into one place. It finds dates in my
Gmail, asks me before adding anything, puts every item on my Google Calendar, and reminds me
once a day by notification or Telegram, more often as a deadline gets close. It's an installable
web app (PWA) for phone and laptop, built for one user (me) and running entirely on free tiers.

It runs in production at orbit-snatra.vercel.app. Sign-in is limited to my own accounts because
it reads my email, so the video below is the way to see it in action.

[orbit-demo.webm](https://github.com/user-attachments/assets/8f282191-8cc5-4fe8-bdae-e18c5ddf846c)

![Today view](docs/screenshots/today.png)

<p align="center">
  <img src="docs/screenshots/phone-today.png" alt="Today on a phone" width="250">
  &nbsp;
  <img src="docs/screenshots/phone-calendar.png" alt="Calendar on a phone" width="250">
</p>

## Features

- **Quick add in plain English.** `DBMS assignment due fri 11:59pm #academics p1` or
  `Physics lab every thu 2-4pm` becomes a dated, tagged, prioritised item, repeating ones included.
- **Four views.** Today (countdowns and what's overdue), List, a drag-and-drop Board by time
  horizon or status, and a month/week Calendar. Plus a Ctrl/⌘+K command palette, keyboard
  shortcuts, and swipe gestures on phones.
- **Dates from Gmail, with my approval.** Orbit scans new mail, finds deadlines and events (even
  in "Important dates" tables), shows the sentence each date came from, and waits for me to
  approve, edit, merge or dismiss. An email with several dates becomes one editable card per
  date, added together with **Add all**.
- **Google Calendar both ways.** Every dated item gets an event in an "Orbit" calendar and
  follows every change. Events I create in Google show up as suggestions; once added, edits
  to title, time or notes sync in both directions.
- **Reminders that scale with the deadline.** At most one notification a day per item: spaced
  out while a deadline is far away, daily in the final stretch and while overdue. They arrive as
  phone/laptop notifications (with **Mark done** and **Snooze** buttons) or as Telegram messages.
- **A Claude connector (MCP).** Claude can list, add, edit and complete items and work through
  the review inbox, through the same rules as the app, so calendar events and reminders follow
  automatically.

| Review inbox | Several dates from one email |
|---|---|
| ![Inbox with calendar and email suggestions](docs/screenshots/inbox.png) | ![One card per date, then Add all](docs/screenshots/inbox-group.png) |

| Board | Calendar |
|---|---|
| ![Board grouped by time horizon](docs/screenshots/board.png) | ![Month calendar](docs/screenshots/calendar.png) |

![Editing a task: reminders preview and checklist](docs/screenshots/item.png)

*Screenshots use made-up demo data.*

## Engineering highlights

- **One path for every change.** The app, Claude, Gmail approvals and the scheduler all write
  through one service layer (`src/server/services/`). That's what guarantees that an item added
  from any of them gets its calendar event and reminders, and it keeps every adapter thin.
- **Exactly-once reminders on unreliable schedulers.** Vercel's free cron runs once a day at
  best, so Supabase `pg_cron` calls a tick endpoint every 15 minutes, with Vercel cron as a
  backup. A per-day run row plus a unique (item, day, channel) log, claimed *before* sending,
  means no reminder is ever sent twice, and a missed day catches up with today's state rather
  than a backlog.
- **Reading dates out of real emails.** `chrono-node` reads "Dec 20" as the year 2020 and
  ignores en-dash ranges like "Feb 5–7", and emails mention past dates all the time. The
  extractor normalises the text first, then keeps a date only when its own clause has a keyword,
  or it sits on a labelled line or in a table row (the label beside it or on the line above).
  It's tested against real email layouts. An optional Claude Haiku extractor handles unusual
  wording, behind a daily cap and with the heuristic as a fallback.
- **"Orbit never sends email," enforced in code.** Gmail's mark-as-read permission technically
  allows sending too, so every Gmail call goes through a guard that permits only reads and one
  specific "remove UNREAD label" write. A test lists the calls it refuses.

## Tech stack

| | |
|---|---|
| App | Next.js 16 (App Router, Server Components, server actions), React 19, TypeScript (strict), Tailwind CSS 4, shadcn/ui, motion |
| Data | Supabase Postgres via Drizzle ORM and migrations; row-level security on as defence in depth |
| Auth | Better Auth: Google sign-in with an email allowlist, database sessions you can revoke |
| Google | Calendar and Gmail REST APIs called with plain `fetch`, refresh tokens encrypted with AES-256-GCM |
| Notifications | Web Push (VAPID) with a hand-written service worker, and a Telegram bot |
| AI | Model Context Protocol server at `/api/mcp`; optional Claude Haiku extractor with structured output |
| Validation | Zod schemas shared by forms, server actions, routes and MCP tools |
| Hosting | Vercel (Mumbai region) and Supabase, both on free plans |

```
Browser / PWA ──► Server Components + Server Actions ─┐
Claude (MCP)  ──► /api/mcp (OAuth or personal token) ─┼─► src/server/services/* ──► Drizzle ──► Postgres
Schedulers    ──► /api/cron/tick (shared secret) ─────┘        │
                                                               ├─► Google Calendar sync
                                                               ├─► reminder schedule (pure function)
                                                               └─► push / Telegram
```

## Security

- Only allowlisted Google accounts can sign in, and the allowlist is checked at sign-up, in the
  proxy and again on every page, action and API call.
- No secret reaches the browser. Google refresh tokens are encrypted; personal API tokens are
  stored only as hashes; secrets are compared in constant time.
- Security headers (no framing, nosniff, HSTS, strict referrer) and rate limits on every endpoint
  reachable without a session.
- Calendar, Gmail and Claude can each be disconnected from Settings at any time.

## Tests

```bash
npm test         # Vitest: ~270 unit and service tests on an in-memory Postgres (PGlite)
npm run e2e      # Playwright: end-to-end tests, including the full Claude OAuth flow
npm run lint && npm run typecheck
```

The tests cover the reminder rule (its worked examples are the test cases), the quick-add
parser, date extraction from emails, duplicate detection, calendar sync both ways, Gmail scans,
the scheduler and Claude's tools.

## Running it locally

```bash
npm install
npx tsx e2e/server.ts   # try it with no accounts: in-memory database + test user on :3100
npm run dev             # the real thing, after filling in .env.local
```

To run your own copy you need free Supabase and Google Cloud accounts; **[docs/SETUP.md](docs/SETUP.md)**
walks through every step, including deploying to Vercel, phone notifications, Telegram and the
Claude connector. More detail: [CLAUDE.md](CLAUDE.md) (architecture and decisions),
[docs/API.md](docs/API.md), [docs/SCHEMA.md](docs/SCHEMA.md),
[docs/REMINDERS.md](docs/REMINDERS.md) and [PROGRESS.md](PROGRESS.md) (built phase by phase,
November–December 2026).

Built with [Claude Code](https://claude.com/claude-code) as a pair programmer.
