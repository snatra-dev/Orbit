# Orbit — progress

**Current state:** Phases 1–3 are complete and committed. Phase 3 added the Calendar (month/week), motion, loading skeletons, swipe to complete/snooze on phones, area editing in Settings, and the PWA (manifest, icons, service worker with offline page, install button). Real Supabase + Google sign-in are still not set up by the user (`docs/SETUP.md`); everything was verified against a local in-memory Postgres with a hand-made test session.
**Next phase:** 4 — Google Calendar. Standing go-ahead from the user (2026-11-19): continue without asking, except before publishing anything others can reach. Phase 4 needs the user's Google Cloud setup to test for real; write `docs/GOOGLE_SETUP.md` first and build/test against mocks until they've done it.

Last updated: 2026-11-20

## Phase checklist

- [x] **0. Plan** — `CLAUDE.md`, `docs/SCHEMA.md`, `docs/API.md`, `docs/REMINDERS.md`, this file. No app code.
- [x] **1. Foundation** — scaffold Next.js 16 + Tailwind 4 + shadcn, Drizzle + first migration (auth tables, `areas`, `settings`), Better Auth with Google + allowlist, `requireUser()`, `proxy.ts`, app shell with design tokens (dark/light, fonts), seed areas, `.env.example`, Vitest set up.
- [x] **2a. Core tracker, part 1** — `items`/`subtasks`/`tags` schema, item service layer, horizon calc, quick add (chrono-node), Today + List views, edit sheet, complete/delete with undo toasts.
- [x] **2b. Core tracker, part 2** — Board (columns by horizon / status, drag = pin or status change), command palette (Ctrl+K) + keyboard shortcuts, subtask checklist + links editing in the sheet, recurrence (RRULE subset + 8-week materialisation), mobile floating add button, `?item=<id>` deep link, Playwright smoke tests.
- [x] **3. Design polish** — Calendar view, motion, empty states, skeletons, mobile nav + swipe gestures, PWA manifest/icons/offline shell. Also: area management in Settings (missed in Phase 2).
- [ ] **4. Google Calendar** — write `docs/GOOGLE_SETUP.md` first and walk the user through it; connect flow, "Orbit" calendar, create/update/delete sync, popup toggle, optional pull-sync, reconnect banner.
- [ ] **5. Reminders** — show the schedule for 3/8/20/45/90 days and get approval; schedule function + tests; tick endpoint; pg_cron + Vercel backup cron; web push; Telegram; Settings UI; test buttons.
- [ ] **6. Claude / MCP** — `/api/mcp`, tools, OAuth via Better Auth + bearer fallback, README connector instructions, end-to-end test.
- [ ] **7. Gmail extraction** — read-only connect, cursor scan, heuristic + optional LLM extractor, Review inbox, duplicates, digest email.
- [ ] **8. Ship it** — security review, error handling, rate limits, Vercel deploy, full README setup guide.

## Phase 3 — what exists now

- Calendar (`/calendar?view=month|week&date=YYYY-MM-DD`): Monday-first month grid (desktop: up to 3 pills per day + "+N more"; phone: colour dots, tap a day to list it below), week view (desktop: 7 columns; phone: day-by-day agenda), prev/next/Today. Multi-day events span their days. Pure grid logic in `src/lib/calendar.ts`; `listItemsInRange` in the items service (any status, events running into the range included).
- Motion (`motion` 14): rows animate in/out and the tick pops; pages fade in (CSS, `(app)/template.tsx`); everything respects reduced motion (`MotionConfig reducedMotion="user"` + the CSS rule).
- Loading skeletons for Today, List, Board, Calendar (`loading.tsx` + `src/components/skeletons.tsx`).
- Phone gestures: swipe a row right = complete (again = reopen), left = snooze reminders until tomorrow (with Undo). Desktop has "Snooze until tomorrow" in the row menu. `snoozeItem` service; rows show "Snoozed till <day>". Reminders honour it from Phase 5.
- Settings → Areas: rename, change the #tag, colour + icon picker, reorder, archive/restore, add (`src/server/services/areas.ts`, `src/lib/areas.ts`).
- PWA: `src/app/manifest.ts`, icons in `public/icons` (from `scripts/generate-icons.mjs`), `public/sw.js` (network-only pages with `/offline` fallback, cache-first hashed assets, no data cached), registered in production only, public `/offline` page, Settings → Install (Chrome prompt / iOS instructions).
- Quick add now clears at once and accepts several entries back to back (it used to ignore Enter while the previous add was still saving).
- Tailwind moved from the `@tailwindcss/turbopack` loader to `@tailwindcss/postcss` (the loader didn't regenerate CSS in dev for new classes).
- Tests: 100 unit/service + 9 Playwright (all pass twice in a row with `--repeat-each=2`).

Verified: Calendar month/week/navigation/opening items in the browser pane and headless screenshots (desktop + phone, dark); swipe with real touch input (Playwright via the DevTools protocol); service worker registers in a production build and serves the offline page when the network is cut; area add/rename/#tag in quick add. Lint, typecheck, unit tests, Playwright and production build green.

## Phase 2b — what exists now

- Repeats: `src/lib/recurrence.ts` (own RRULE subset: DAILY/WEEKLY/MONTHLY, INTERVAL, BYDAY, UNTIL, COUNT — expanded on IST dates, no library), quick add understands "every mon 2-4pm", "daily", "every 2 weeks", "every weekday", "every other month". `src/server/services/series.ts`: hidden template row + occurrences for 8 weeks ahead, `makeRecurring`, `stopRepeating`, `applyToFutureOccurrences`, `materialiseAllSeries` (for the Phase 5 tick), `saveItem` (the sheet's Save).
- `src/server/services/subtasks.ts`: add / update (tick, rename) / delete / move up-down. Links are edited in the sheet and saved with the form (http/https only).
- Sheet (`src/components/items/item-form.tsx`): Repeat section (start repeating; for an occurrence: "apply to later ones too" and "stop repeating after this one"), Checklist (saves each change at once), Links. Mirrored in the URL as `?item=<id>`; opening such a URL opens the sheet.
- Board (`/board`, `?by=status`): `@dnd-kit/core`, mouse + long-press touch + keyboard (Space to pick up/drop, Enter opens), optimistic moves. Horizon board: drop = pin. Status board: To do / In progress / Done (last 14 days).
- Command palette (`src/components/shell/command-palette.tsx`, cmdk via shadcn): search items (one row per series), add via quick-add syntax, go to views, theme, shortcuts. Shortcuts: Ctrl/⌘+K, N, G then T/L/B/C/I/S, ?.
- Phone: floating + button above the bottom nav opens quick add in a bottom sheet.
- Playwright: `npm run e2e` (first time: `npm run e2e:install`). `e2e/server.ts` starts an in-memory Postgres + seeded test user + `next dev` on :3100; 4 smoke tests (sign-in redirect; quick add → sheet → checklist → complete/undo; palette add-repeating + navigate; phone add button).
- Tests: 87 unit/service tests + 4 Playwright tests.

Verified in the browser (local test database): repeating quick add (8 Mondays created), sheet checklist / links / save, `?item=` deep link on a fresh load, Board drag in both modes (phone and desktop widths), palette search / add / navigate, `G` `B` shortcut, phone add button. Lint, typecheck, unit tests, Playwright (twice) and production build green.

## Phase 2a — what exists now

- Migration `0001_items.sql`: enums, `items` (all columns from SCHEMA.md, incl. reminder/gcal/recurrence fields not used yet), `subtasks`, `tags`, `item_tags`; RLS on all.
- Pure logic with tests: `src/lib/time.ts` (IST local-date helpers), `src/lib/horizon.ts`, `src/lib/format.ts` (row date labels), `src/lib/quick-add/parse.ts`.
- `src/server/services/items.ts`: create / update / setStatus / pinHorizon / delete (soft) / restore / getItem / listItems / getDashboard / quickAdd. Tested against PGlite (in-memory Postgres) with the real migrations.
- `src/server/actions/items.ts`: thin server actions returning `{ ok, data | error }`.
- UI: quick-add bar with live parse preview, Today (countdown cards, Overdue / Today / Next 7 days), List (group by horizon or area, area/status filters, search — all in the URL), item rows (tick to complete, menu: edit / move to horizon / delete), edit sheet, undo toasts (8 s).
- Tests: 58 in total.

Verified in the browser on a local in-memory Postgres with a test session (see CLAUDE.md → Commands): quick add with chips, all Today groups, countdowns, complete + Undo, delete + Undo, edit sheet save, List grouping/filter/search, phone layout, no console errors. Lint, typecheck, tests and production build green.

## Phase 1 — what exists now

- Next.js 16.4 app (App Router, TS strict, Tailwind 4, shadcn `radix-nova`), `npm run build` passes.
- `src/lib/env.ts` (Zod-validated env, lazy), `.env.example`, `src/lib/allowlist.ts`, `src/lib/config.ts` (`APP_NAME`), `src/lib/time.ts`.
- Drizzle schema: Better Auth tables (`user`, `session`, `account`, `verification`) + `areas` + `settings`, RLS enabled on all six; migration `src/server/db/drizzle/0000_init.sql`; idempotent seed (8 areas + settings row).
- Better Auth: Google sign-in (identity scopes only), 90-day sliding sessions, allowlist enforced in the user-creation hook, in `getUser()/requireUser()` on every request, and optimistically in `src/proxy.ts`.
- UI: sign-in page, app shell (desktop sidebar with areas + user menu, phone bottom nav), Today/List/Board/Calendar/Inbox placeholder pages, Settings (theme toggle, areas list, account + sign out). Design tokens for dark/light, violet-indigo accent, area colours.
- Tests: 18 Vitest tests (allowlist, env parsing, RLS on every table, seed data).

Verified: lint, typecheck, tests, production build; sign-in page and shell checked visually in dark, light and phone widths (shell via a temporary mock route, since no database exists yet).
**Not verified:** the Google sign-in round trip, the allowlist rejection path, migrations and seed against Supabase.

Deliberately left for later: passkeys and the signed-in-devices list (Settings work), the mobile add button and command palette (Phase 2, they need quick add), Playwright (first smoke test comes with Phase 2 views), PWA manifest (Phase 3).

## Decisions made in Phase 3 (details in `CLAUDE.md`)

- Week view is time-ordered lists per day, not an hourly grid: tasks are points in time, events are few; a grid would be mostly empty space. Revisit if Google Calendar events (Phase 4) make days crowded.
- Hand-written service worker instead of Serwist: it only needs an offline fallback now and push handlers in Phase 5; no build plugin needed. No page data is cached (private, changes often).
- Swipe left = snooze (reminders), not "postpone the deadline" — the brief's "snooze" is about reminders.
- Archiving an area hides it but keeps it on its items; there is no hard delete.

## Decisions made in Phase 2b (details in `CLAUDE.md`)

- Recurrence without a library: `rrule` (2.8, last release 2023) has timezone pitfalls and is far bigger than needed. A tested RRULE subset on IST dates covers weekly labs, daily habits and monthly dues; the stored string stays standard.
- A series is a hidden template row; only occurrences appear anywhere. Deleted occurrences are never re-created (unique `(series_id, occurrence_on)`). Changing a repeat rule = "stop repeating" + set a new one (no rule editing UI).
- Countdown cards skip repeating items.
- Board drag on phones is a long-press (so swiping still scrolls columns); the sheet's Horizon/Status fields are the non-drag alternative.
- Until Phase 5 wires the tick, a series only has occurrences up to 8 weeks from when it was created.

## Decisions made in Phase 2a (details in `CLAUDE.md`)

- Phase 2 split into 2a/2b (too big for one session).
- Horizon: overdue/today → Today, 1–7 days → This week, 8–31 → This month, later → Long term, no date → "No date" group. A pin overrides.
- All-day items store midnight IST of their date; quick add makes a date without a time all-day; a time range makes an event.
- Service tests run on PGlite (dev dependency only).

## Decisions made in Phase 1 (details in `CLAUDE.md`)

- Next's Cache Components mode is switched off — every page is per-user and dynamic.
- `env()`, `db()`, `auth()` are lazy so tooling and builds work without secrets.
- Passkeys deferred to the Settings/devices work.

## Decisions made in Phase 0 (details in `CLAUDE.md`)

- Better Auth replaces Auth.js (Auth.js v5 is still beta and in maintenance mode).
- Scheduler = Supabase `pg_cron` every 15 min (primary) + one Vercel daily cron (backup), because Vercel Hobby cron is daily-only with hour precision.
- MCP auth = OAuth (works with claude.ai connectors) + rotatable bearer token for Claude Code.
- Reminder dates are computed on the fly, not stored.
- Recurring items are materialised as normal items for a rolling 8-week window.
- Sign-in and Google integrations are separate OAuth flows; the integration account is chosen in Phase 4.

## Known issues / blockers

1. ~~Git not installed~~ — resolved 2026-11-11: Git for Windows 2.56 installed via winget (`C:\Program Files\Git`), repo initialised on `main`, Phase 0 committed. No remote yet (GitHub comes in Phase 8).
2. ~~Project inside OneDrive~~ — resolved 2026-11-11: copied to `C:\dev\orbit` (with Git history). Work only there; the old `OneDrive\Desktop\To-do list and event tracker claude code project` folder is a stale copy the user can delete.
3. Real Google sign-in and Supabase have still not been exercised (the user hasn't done `docs/SETUP.md` yet). App behaviour was verified on a local Postgres instead.
5. GitHub: the user wants a private GitHub repo (they'll set it up later). GitHub stores the code; Vercel still hosts the app, since GitHub can't run a server app. The user was told; the plan is unchanged unless they say otherwise.
4. `npm audit` reported 7 moderate advisories in lint tooling (`minimatch` under `typescript-eslint`); `npm audit fix` was run. Dev-only, not shipped.

## Open questions for the user (answers change Phase 1–4 details)

Answered 2026-11-11:
- Name: **Orbit** for now (user knows it can be renamed later; keep the name in one constant/config so renaming is cheap).
- Phone: **Android + Chrome**.
- Accent colour: no preference — "whatever looks classy and aesthetic". Designer's choice; proposal is violet-indigo on near-black neutrals.
- The user has a personal Gmail (used for Git commits, and recommended for the future GitHub account). It is available as the fallback account for Google integrations in Phase 4.
- The user is new to Git, GitHub, Supabase and Google Cloud: give click-by-click steps and explain what each service is for. Never ask them to paste secrets into chat — tell them which file to put them in.

Still open:
1. None blocking. `ALLOWED_EMAILS` is set by the user in `.env.local` (recommended: college account + personal Gmail, so access survives graduation).

## Manual steps for the user

Now (to try it with your own account) — full click-by-click instructions are in `docs/SETUP.md`:
- [ ] Copy `.env.example` to `.env.local`.
- [ ] Create the Supabase project (Mumbai), put the Transaction pooler URI in `DATABASE_URL`.
- [ ] Create the Google Cloud project + OAuth client with the personal Gmail; add test users; fill `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`.
- [ ] Generate `BETTER_AUTH_SECRET`; set `ALLOWED_EMAILS`.
- [ ] `npm run db:migrate`, `npm run db:seed`, `npm run dev`, sign in at http://localhost:3000.
- [ ] Delete the old OneDrive Desktop copy of the project.

Later: Vercel project (Phase 8, or earlier for testing push on the phone), VAPID keys (Phase 5, generated by a command), Telegram bot via @BotFather (Phase 5, optional), Anthropic API key (Phase 7, optional).

## Env vars

In use: `DATABASE_URL` (+ optional `DATABASE_POOL_MAX`), `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAILS` (documented in `.env.example`).
