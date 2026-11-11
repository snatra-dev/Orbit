# Prompt for Claude Code — "Orbit": personal task & deadline tracker

> Paste everything below the line into Claude Code in an empty folder.
> Start Phase 0 with a strong model (Opus). Most later phases run fine on Sonnet. Switch with `/model` between phases.
> When you start a new session or switch models, begin with: **"Read CLAUDE.md and PROGRESS.md, then continue with the next phase."**

---

You're building a personal productivity web app for me (a single user, a BITS Pilani CSE student). It's a to-do list and deadline/event tracker. It syncs with my Google Calendar, reminds me about deadlines at regular intervals, pulls important dates out of my Gmail for me to check, and Claude can control it through an MCP server. It must look beautiful. Working name: **Orbit** (rename it if you have a better idea).

## How you must work (read this first)

1. **Work in phases. Never start the next phase without my go-ahead.** At the end of every phase:
   - run lint, typecheck and the tests, and fix any failures
   - `git commit` with a clear message
   - update `PROGRESS.md`: what's done, what's left, known issues, any env vars or manual steps I need to do, and the exact next phase
   - give me a short summary and a list of things I must do by hand (API keys, Google Cloud settings, etc.), then **stop and wait**.
2. In Phase 0, create a **`CLAUDE.md`** with the architecture, conventions, folder structure, commands, and the key decisions. Keep it up to date. A different model in a fresh session should be able to pick up from `CLAUDE.md` + `PROGRESS.md` alone, so write them for that reader.
3. Keep each phase small enough to finish in one session. If a phase gets too big, split it (4a, 4b) and say so.
4. Don't over-engineer. Use free tiers. Prefer boring, well-documented libraries. Check current docs for anything that changes often (Google APIs, MCP SDK, Next.js, web push on iOS) instead of relying on memory.
5. Never commit secrets. Use `.env.local` plus an `.env.example` with every variable documented.
6. If a requirement turns out to be impossible or a bad idea, tell me and suggest the closest good alternative. Don't silently skip it.

## The product

### 1. Access: only me, on my laptop and my phone
- One user. Sign in with Google OAuth, restricted to an **email allowlist** (env var `ALLOWED_EMAILS`). Reject everyone else, server-side, on every route and API.
- Locking it to physical devices isn't really practical, so pair the allowlist with long-lived sessions on my two devices. Optionally add passkey (WebAuthn) sign-in if it's cheap to add. Add a "signed-in devices" list in Settings so I can revoke one.
- Ship it as an installable **PWA** (manifest, icons, offline shell, add to home screen) so it feels like a native app on my phone and laptop.

### 2. Tasks & events
Each item has: title, notes (markdown), type (**task** or **event**), due date/time or start–end, status (todo / in progress / done / dropped), priority (P1–P3), subtasks/checklist, links, source (manual / Claude / Gmail), Google Calendar event id, a reminder schedule, and created/updated timestamps. Recurring items (weekly lab, etc.) are supported.

**Two category systems, both filterable:**
- **Horizon** (how far away it is): `Today`, `This week` (short term), `This month` (moderate), `Long term` (more than ~1 month). Computed automatically from the deadline and moved along as time passes, but I can pin one manually.
- **Area** (what part of my life): `Academics` (quizzes, midsems, compres, assignments, labs), `Clubs & Depts`, `Internships`, `Hackathons & Competitions`, `Events`, `Entrepreneurship`, `Freelance & Content`, `Admin & Personal` (fees, forms, registrations). Each area has a colour and icon. I can add, rename, recolour and reorder areas in Settings.
- Free-form **tags** on top of that.

### 3. Views
- **Today / Dashboard**: overdue (highlighted), due today, next 7 days, a small "upcoming deadlines" countdown, and a quick-add bar.
- **List view**: group by horizon or area, with filters, search, sort.
- **Board view**: Kanban columns by horizon (drag to re-pin) or by status.
- **Calendar view**: month and week, showing my tasks and events (and optionally my Google Calendar events, greyed out).
- **Review inbox** for items extracted from Gmail (see §6).
- **Quick add with natural language**: "DBMS assignment due fri 11:59pm #academics p1" should parse the date, area and priority (use `chrono-node` or similar). Command palette (⌘K / Ctrl+K) and keyboard shortcuts on desktop; bottom nav and a floating add button on mobile.

### 4. Google Calendar sync
- Connect my Google account (scope: Calendar). Use a dedicated calendar called "Orbit" by default, with the option to pick an existing one.
- Creating, editing, completing or deleting an item with a date creates, updates or removes the matching calendar event. Deadlines become events at the due time (or all-day). Store the event id.
- Google Calendar popups are optional (off by default, see §5). Calendar popups can't do "daily until done", so the app's own scheduler owns the reminder schedule.
- Optional: import or refresh changes made on the calendar side (edited times, deleted events), using incremental sync tokens. Last write wins; show a small "synced" or "sync error" indicator.

### 5. Reminders: at most once a day, spaced by how far away the deadline is
- **Never more than one reminder per day.** Reminders go out once a day at a time I choose (default 9:00 AM IST, editable in Settings).
- The schedule **scales with the task's duration** (time from creation to deadline): sparse checkpoints while the deadline is far away, then **every day** for the final stretch, and **every day while overdue until I mark it done**.
- Example: an assignment due in 20 days gets reminders at **15, 10 and 5 days left, then every day** (4, 3, 2, 1, due day, then overdue days) until it's done. The numbers must adapt to the duration. Use something like this rule (put it in one well-tested pure function with constants I can tweak in Settings):
  - `step = clamp(round(duration_days / 4), 1, 7)` days
  - checkpoints at `due − k·step` for k = 2, 3, 4… (only dates after today)
  - daily from `due − step` up to the due date, then daily while overdue
  - tasks due in ≤ 3 days: daily from creation
  - so 20 days → 15, 10, then daily from 5; 8 days → 6, 4, then daily from 2; 60 days → every 7 days, then daily for the last week
  - in Phase 5, show me the computed schedule for 3, 8, 20, 45 and 90 days so I can approve or tweak the rule before you wire it up
- I can override the schedule per item (pick days manually or "daily from X days before"). The item's detail view shows its upcoming reminder dates.
- Recompute the schedule when the deadline changes. No reminders for done or dropped items.
- **Grouping:** if several items have a reminder on the same day, send **one combined notification** for that day (e.g. "3 deadlines: DBMS assignment — 5 days · Hackathon reg — tomorrow · …"), tapping opens the Today view. Make "combined vs one per task" a setting, default combined.
- Delivery channels:
  - **Web Push** to my laptop and phone. On **Android**, Chrome supports web push from the site even without installing it, but install the PWA anyway so it behaves like an app. On iPhone it only works once installed to the home screen. Include a "Send test notification" button in Settings and a short note in the README about turning off battery optimisation for Chrome on Android so notifications aren't delayed.
  - **Google Calendar**: create the deadline events, but leave popup reminders **off by default** so I don't get pinged twice. Make it a toggle.
  - Optional backup channel: a free **Telegram bot** (very reliable on Android even when Chrome's notifications get delayed). I link it by sending the bot a code shown in Settings. Each channel can be turned on or off.
  - Optional: the daily reminder also as an email.
- **Scheduler:** since it runs once a day, a single daily job is enough (Vercel Cron on the free plan works for this). Make it idempotent (record what was sent per item per day) and have it catch up if a day's run was missed.
- Notification actions: "Mark done", "Snooze to tomorrow", "Open".

### 6. Gmail: extract important dates for me to check
- Connect Gmail with **read-only** scope. On a schedule (e.g. every few hours) and on demand, scan new mail since the last run (store a cursor). Focus on my college and club mail and likely-important senders, with a configurable sender/keyword allowlist and blocklist in Settings.
- Extract candidate items: title, date/time, deadline vs event, suggested area, the source email (subject, sender, link back to the Gmail thread), and the exact snippet the date came from, so I can check it.
- Make the extractor **pluggable**:
  - a free default: heuristics (`chrono-node` + keyword rules for "deadline", "due", "register by", "quiz", "midsem", "last date", etc.)
  - an optional LLM extractor using the Anthropic API with a small, cheap model (e.g. Claude Haiku), structured JSON output, a confidence score, behind an env flag, with a per-day cap on how many emails it processes so costs stay low.
- Every candidate lands in the **Review inbox** first, **never straight into the tracker**. For each one I can approve as-is, edit then approve, merge into an existing item (detect likely duplicates), or reject. Approving creates the item, the calendar event and the reminders.
- Send me a **digest email** (via the Gmail API with send scope, or Resend) listing every new candidate with its date, source and snippet, plus a link to the Review inbox. This is how I check every detail before it goes in.

### 7. Claude integration (MCP server)
- Expose the app as a **remote MCP server** (TypeScript MCP SDK, Streamable HTTP transport) so I can use it from Claude (claude.ai / desktop / mobile as a custom connector) and from Claude Code.
- Tools: `add_task`, `add_event`, `list_items` (filters: horizon, area, status, date range), `update_item`, `complete_item`, `delete_item`, `get_upcoming` (next N days), `get_review_inbox`, `approve_candidate`, `reject_candidate`, `set_reminders`, `list_areas`. Write clear tool descriptions with examples so Claude picks the right area and horizon. Natural dates like "next Friday 5pm" should be accepted and resolved in **Asia/Kolkata**.
- Anything added through MCP goes through the **same service layer** as the UI, so it also creates the Google Calendar event and the reminders automatically.
- Secure it. Check the current MCP authorization spec and what claude.ai custom connectors support. Implement OAuth if that's practical; otherwise use a long random secret token (header or URL path) that I can rotate in Settings. It must never be publicly writable.
- Document in `README.md` exactly how to add the connector in Claude and in Claude Code.

### 8. Look and feel: make it genuinely beautiful
- Direction: calm, polished and modern. Think **Things 3 × Linear × Arc**. Dark mode first, with a light mode too. Soft depth, subtle glass/blur on overlays, generous spacing, rounded corners, one strong accent colour plus the area colours.
- Good typography (e.g. Geist or Inter for UI, an optional display font for headings), tabular numbers for times and countdowns.
- Small, tasteful motion (Framer Motion): checking off a task, reordering, page transitions. Respect `prefers-reduced-motion`.
- Thoughtful empty states, loading skeletons, toasts with undo.
- Fully responsive. The phone experience matters as much as the laptop one: thumb-friendly, swipe to complete/snooze on mobile.
- Accessible: keyboard navigable, proper contrast, focus rings.

## Suggested stack (change it only if you have a strong reason, and explain why)
- **Next.js (App Router) + TypeScript**, Tailwind CSS, shadcn/ui, Framer Motion, lucide icons
- **Supabase** (Postgres + Row Level Security + `pg_cron`) with Drizzle or Prisma, or another free Postgres host
- **Auth.js** (or Supabase Auth) with Google, plus the allowlist
- `googleapis` for Calendar and Gmail; `web-push` with VAPID keys; `chrono-node`; Zod everywhere for validation
- `@modelcontextprotocol/sdk` for the MCP server
- Deploy on **Vercel** (free); scheduler as described in §5
- Vitest for unit tests, Playwright for a few end-to-end smoke tests
- Timezone: store UTC, display and parse in **Asia/Kolkata**

## Phases

| Phase | What | Suggested model |
|---|---|---|
| **0. Plan** | Read this whole brief. Write `CLAUDE.md` (architecture, data model, folder structure, conventions) and `PROGRESS.md` (the phase checklist). Write the DB schema and the list of API routes and MCP tools. Ask me any questions you need answered. **No app code yet.** | Opus |
| **1. Foundation** | Scaffold Next.js, Tailwind, shadcn, DB + migrations, Google sign-in + allowlist, base layout with the design tokens (colours, fonts, dark/light), seed the areas. | Sonnet |
| **2. Core tracker** | Item CRUD through a single service layer, horizon auto-calculation, areas/tags, the List, Today and Board views, quick add with natural-language parsing, command palette. | Sonnet |
| **3. Design polish** | Calendar view, animations, empty states, mobile layout and gestures, PWA manifest + icons + offline shell. Make it look stunning. | Opus or Sonnet |
| **4. Google Calendar** | OAuth connect, the "Orbit" calendar, create/update/delete sync, optional popup toggle, optional sync back from the calendar. | Sonnet |
| **5. Reminders** | The schedule function + unit tests for the worked examples, daily bundled run with exactly-once log, Web Push (tested on Android + laptop), optional Telegram bot, test-notification buttons, Settings UI. | Sonnet |
| **6. Claude / MCP** | Remote MCP server, tools, auth, README instructions for connecting it in Claude and Claude Code. Test it end to end. | Opus |
| **7. Gmail extraction** | Read-only Gmail connect, cursor-based scanning, heuristic extractor + optional LLM extractor, Review inbox UI, duplicate detection, digest email. | Sonnet (Opus if extraction quality is poor) |
| **8. Ship it** | Security review (every route checks the allowlist, MCP auth, no secrets on the client, RLS), error handling, rate limits, deploy to Vercel, step-by-step setup guide in `README.md`. | Opus |

## Manual setup I'll need help with (give me clear step-by-step guides when we get there)
- Google Cloud project: OAuth consent screen, enabling the Calendar and Gmail APIs, credentials, redirect URIs. Flag this: while the app is in "Testing" mode, Google refresh tokens expire after 7 days. Tell me the right fix for a personal single-user app (e.g. switching the publishing status to "In production" and accepting the unverified-app warning) and what that implies.
- My email is a college Google Workspace account. Check whether that changes anything (e.g. admin restrictions on third-party apps) and tell me whether to use it or a personal Gmail for the integrations.
- Supabase project, Vercel project, VAPID keys, an Anthropic API key (optional; Gmail extraction only), and a Resend key if used.

When we reach Phase 4 (before writing any Google code), write `docs/GOOGLE_SETUP.md` following the instructions in the appendix below, and walk me through it.

Start with **Phase 0** now.

---

## Appendix: Google setup guide (you can also paste this on its own at any time)

> I need exact, click-by-click steps to set up Google Cloud for this app (Google Calendar + Gmail read-only + Gmail send). Check the **current** Google documentation for each point, since these console screens and rules change. Write the guide to `docs/GOOGLE_SETUP.md` and walk me through it one step at a time, waiting for me to confirm each step before the next.
>
> Cover:
> 1. **Which account to use.** My main email is a college Google Workspace account (BITS Pilani). Explain how to check whether my college admins allow it:
>    - Can I create a Google Cloud project under the college organisation? If yes, can the OAuth consent screen be set to **Internal**? (Internal apps skip verification and their tokens don't expire after 7 days.)
>    - Does the Workspace admin block third-party apps from accessing Gmail/Calendar? How do I test this quickly?
>    - If the college account is blocked or limited, show me how to use a **personal Gmail** for the Google Cloud project instead, and whether the app can still read my college inbox (e.g. by having my college mail forwarded to the personal Gmail) and which calendar it should write to.
> 2. **Creating the project:** new project, enabling the Google Calendar API and Gmail API, the OAuth consent screen (app name, support email, scopes: `calendar` or `calendar.events`, `gmail.readonly`, `gmail.send`), adding myself as a test user, and creating the OAuth Client ID (type "Web application") with the exact redirect URIs for both `http://localhost:3000` and my Vercel URL. Show which values go into `.env.local`.
> 3. **The 7-day problem.** Explain plainly: while the consent screen is "External" with publishing status **Testing**, refresh tokens expire after 7 days, so Calendar and Gmail stop working every week. Then give me the fix:
>    - Option A: use **Internal** (only possible for a Workspace project, see step 1).
>    - Option B: click **Publish app** to switch the status to **In production** without submitting for verification. Explain what that means for a personal single-user app: the "Google hasn't verified this app" warning screen I'll click through (Advanced → Go to app), the user limit for unverified apps, and whether the restricted `gmail.readonly` scope changes anything.
>    - Check which of these is still accurate in today's docs and tell me which option you recommend for me.
> 4. **Making the app handle it gracefully:** request offline access with `access_type=offline` and `prompt=consent` so we get a refresh token, store it encrypted, detect `invalid_grant` errors, show a "Reconnect Google" banner in the app, and send me a notification if the connection breaks.
> 5. **Testing:** how to confirm everything works (connect, create a test calendar event, read one email), and how to check the token is still valid after a week.
> 6. **Security:** where to see and revoke the app's access in my Google account, and how to rotate the client secret.
