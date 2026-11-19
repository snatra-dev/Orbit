# Orbit — progress

**Current state:** Phase 2a (core tracker: items, quick add, Today + List, editing, undo) is committed. Real Supabase + Google sign-in are still not set up by the user (`docs/SETUP.md`); everything was verified against a local in-memory Postgres with a hand-made test session.
**Next phase:** 2b — Board, command palette, subtasks/tags/links editing, recurrence, mobile add button, first Playwright test. Do not start it until the user says so.

Last updated: 2026-11-19

## Phase checklist

- [x] **0. Plan** — `CLAUDE.md`, `docs/SCHEMA.md`, `docs/API.md`, `docs/REMINDERS.md`, this file. No app code.
- [x] **1. Foundation** — scaffold Next.js 16 + Tailwind 4 + shadcn, Drizzle + first migration (auth tables, `areas`, `settings`), Better Auth with Google + allowlist, `requireUser()`, `proxy.ts`, app shell with design tokens (dark/light, fonts), seed areas, `.env.example`, Vitest set up.
- [x] **2a. Core tracker, part 1** — `items`/`subtasks`/`tags` schema, item service layer, horizon calc, quick add (chrono-node), Today + List views, edit sheet, complete/delete with undo toasts.
- [ ] **2b. Core tracker, part 2** — Board (columns by horizon / status, drag = pin or status change), command palette (Ctrl+K) + keyboard shortcuts, subtask checklist + links editing in the sheet, recurrence (RRULE series + 8-week materialisation; pick the library), mobile floating add button, `?item=<id>` deep link, first Playwright smoke test.
- [ ] **3. Design polish** — Calendar view, motion, empty states, skeletons, mobile nav + swipe gestures, PWA manifest/icons/offline shell.
- [ ] **4. Google Calendar** — write `docs/GOOGLE_SETUP.md` first and walk the user through it; connect flow, "Orbit" calendar, create/update/delete sync, popup toggle, optional pull-sync, reconnect banner.
- [ ] **5. Reminders** — show the schedule for 3/8/20/45/90 days and get approval; schedule function + tests; tick endpoint; pg_cron + Vercel backup cron; web push; Telegram; Settings UI; test buttons.
- [ ] **6. Claude / MCP** — `/api/mcp`, tools, OAuth via Better Auth + bearer fallback, README connector instructions, end-to-end test.
- [ ] **7. Gmail extraction** — read-only connect, cursor scan, heuristic + optional LLM extractor, Review inbox, duplicates, digest email.
- [ ] **8. Ship it** — security review, error handling, rate limits, Vercel deploy, full README setup guide.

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

## Decisions made in Phase 2a (details in `CLAUDE.md`)

- Phase 2 split into 2a/2b (too big for one session).
- Horizon: overdue/today → Today, 1–7 days → This week, 8–31 → This month, later → Long term, no date → "No date" group. A pin overrides.
- All-day items store midnight IST of their date; quick add makes a date without a time all-day; a time range makes an event.
- The edit sheet opens from client state, not `?item=` (deep link moved to 2b).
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

In use: `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAILS` (documented in `.env.example`).
