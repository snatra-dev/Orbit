# Orbit — progress

**Current state:** All phases (1–8b) are done. **Orbit is live at https://orbit-snatra.vercel.app** (Vercel Hobby, region `bom1`; public GitHub repo `snatra-dev/Orbit` (made public 2026-12-20; the README is a recruiter showcase with screenshots and a demo video), every push to `main` deploys). Real accounts verified end to end on 2026-11-21/22: Supabase (Mumbai), Google sign-in (BITS + personal Gmail allowed), Google Calendar and Gmail (personal Gmail via the Personal-mode project `orbit-integrations`; BITS mail is forwarded there), phone PWA + push notifications, Supabase `pg_cron` tick every 15 min (answers 200). Locally the campus network blocks port 6543, so `.env.local` uses the session pooler on 5432; Vercel uses the transaction pooler on 6543.
**Next:** nothing planned. Open items: the user reconnects Gmail once for read/unread (2026-12-03). Other open items are the user's: the Claude connector (their BITS Claude account is suspended by Anthropic, so they'll connect from their personal Claude account), optional Telegram, and tidying spare client secrets in the Google project. Ideas if asked: easier setup for friends (Deploy button, auto-migrate, secret script).

Last updated: 2026-12-03

## Phase checklist

- [x] **0. Plan** — `CLAUDE.md`, `docs/SCHEMA.md`, `docs/API.md`, `docs/REMINDERS.md`, this file. No app code.
- [x] **1. Foundation** — scaffold Next.js 16 + Tailwind 4 + shadcn, Drizzle + first migration (auth tables, `areas`, `settings`), Better Auth with Google + allowlist, `requireUser()`, `proxy.ts`, app shell with design tokens (dark/light, fonts), seed areas, `.env.example`, Vitest set up.
- [x] **2a. Core tracker, part 1** — `items`/`subtasks`/`tags` schema, item service layer, horizon calc, quick add (chrono-node), Today + List views, edit sheet, complete/delete with undo toasts.
- [x] **2b. Core tracker, part 2** — Board (columns by horizon / status, drag = pin or status change), command palette (Ctrl+K) + keyboard shortcuts, subtask checklist + links editing in the sheet, recurrence (RRULE subset + 8-week materialisation), mobile floating add button, `?item=<id>` deep link, Playwright smoke tests.
- [x] **3. Design polish** — Calendar view, motion, empty states, skeletons, mobile nav + swipe gestures, PWA manifest/icons/offline shell. Also: area management in Settings (missed in Phase 2).
- [x] **4a. Google Calendar push** — `docs/GOOGLE_SETUP.md`; connect flow, "Orbit" calendar, create/update/delete sync, popup toggle, calendar picker, reconnect banner.
- [x] **4b. Google Calendar pull** — optional pull-sync (incremental sync tokens, last write wins) + Google events greyed out in the Calendar view.
- [x] **5a. Reminders** — schedule approved (2026-11-20, as is); schedule function + tests; daily run; tick endpoint; pg_cron instructions + Vercel backup crons; web push; Settings UI; test button; per-item overrides.
- [x] **5b. Telegram** — optional backup channel. (Reminder email → Phase 7.)
- [x] **6. Claude / MCP** — `/api/mcp`, tools, OAuth via Better Auth + bearer fallback, connector instructions (`docs/SETUP.md` → Phase 6; README in Phase 8), end-to-end test.
- [x] **7a. Gmail → Review inbox** — read-only connect, cursor scan, heuristic extractor, Review inbox (approve / edit / merge / dismiss), duplicates, filters, Claude inbox tools.
- [x] **7b. Optional AI extractor + emails** — LLM extractor with daily cap, digest email, optional reminder email.
- [x] **8a. Ship it: hardening** — security review, error handling, rate limits, README, going-live guide.
- [x] **8b. Go live** — user set up accounts and deployed (with their go-ahead); real integrations verified; fixed what production turned up; "Show full email" in the Review inbox.

## Phase 8b — what exists now

- Live on Vercel with the user's real Supabase/Google accounts; Google production redirect URIs added; phone installed as a PWA with push working; `pg_cron` + `pg_net` job `orbit-tick` (secret in Supabase Vault as `orbit_cron_secret`) calls `/api/cron/tick` every 15 min, plus the two Vercel backup crons.
- Production fix: pages loaded once, then hung on reload. A paused Vercel instance reused Postgres connections the Supabase pooler had dropped. The DB driver is now `pg` + `drizzle-orm/node-postgres` with `attachDatabasePool` (`@vercel/functions` 3.10.6) and idle/connect/query timeouts. Also `src/app/loading.tsx` (paints at once, so the PWA leaves its splash screen) and the app layout's queries run in parallel.
- **Show full email** (Review inbox): each suggestion has "Show full email", which fetches that message from Gmail on demand (`getCandidateEmail` in `services/gmail.ts` → `getCandidateEmailAction`), shows it as plain text with links clickable and the source sentence highlighted (`src/components/inbox/full-email.tsx`), quoted replies included (`parseGmailMessage(…, { keepQuoted: true })`). Nothing is stored; deleted email / Gmail disconnected give a clear message.
- Tests: 230 unit/service (2 new for the full email); Playwright's `page` fixture waits for `networkidle` after `goto`.
- **College Gmail direct (2026-12-03):** Gmail now reads the **BITS mailbox itself** through a third Personal-mode project `orbit-gmail`, owned by the BITS account (`GOOGLE_GMAIL_CLIENT_ID/SECRET` in Vercel). Calendar stays on the personal account. Forwarding to the personal Gmail can be turned off.
- **Orbit never sends email (user's rule, 2026-12-03):** digest, email reminders and all send code removed (migration `0008_no_email`), Gmail scope read-only, Gmail client GET-only.
- **Calendar reconnect fix:** disconnect + reconnect used to duplicate every event; `relinkCalendarEvents()` now links existing events back (2 duplicates in the user's calendar were removed by hand).
- **All mail (2026-12-03):** Inbox now has two tabs, Suggestions and **All mail** (every email the scan reads, kept 60 days, migration `0009_all_mail`). Opening an email shows it as text and marks it **read in the BITS Gmail** (scope `gmail.modify`, which the user OK'd on the condition Orbit never sends — the client allows only reads and the UNREAD label); Mark unread; Unread only filter; reading in Gmail shows in Orbit after the next scan. Emails with attachments/pictures get icons and a "Orbit can't show …" notice with Open in Gmail ("mostly a picture" for posters). The user reconnected (modify scope live). "Show older emails" pages 100 at a time; the tick back-fills 60 days of older mail, 80 emails per 15-minute tick (migration `0010_mail_backfill`). **Add to Orbit** on every opened email: the add form, prefilled from the date found (or the subject), saved through the items service (calendar + reminders when dated; an undated task stays in Orbit), with the email link; that email's pending suggestions are marked approved (`emailDraft`/`addFromEmail` in `services/candidates.ts`; form fields shared with Suggestions → Edit in `components/inbox/item-fields.tsx`). Tests: 249 unit/service + inbox/mobile Playwright. **2026-12-05:** the scan reads Promotions/Social/Forums too (the BITS inbox has no tabs) but keeps that mail only when it looks useful (`src/lib/extract/relevance.ts`, free keyword check; campus senders always kept); spam/trash/sent/drafts are never read. Older promotional mail wasn't back-filled (user's choice). Mail from outside BITS is tagged **External** in All mail and never becomes a suggestion (Add to Orbit still works). **2026-12-06 — Google Calendar suggestions:** until Claude is connected, events the user puts in their own Google calendars show in Inbox → Suggestions under "From your Google Calendar" (Add to Orbit / Edit / Dismiss with Undo / Dismiss all). Added events become Orbit items (Calendar, Board, reminders) with source `gcal` and are **not** copied back to Google (no duplicate); the Calendar view hides their greyed Google copy. Later the same day (user's choice): edits sync **both ways** — title, date/time and notes changed in Orbit update the Google event, and Google edits reach the item in the daily refresh (newer wins); done/delete never sync either way. No end date on how far ahead it looks; refreshed **once a day** just before the reminders, plus Scan now. Repeating events (timetable) are skipped. **2026-12-08 — several dates per email:** the free date finder reads every important date in an email (its own clause decides what it is; labelled lines like "Abstract: 15 Jan" count; up to 8), and no longer misreads "Dec 20" as 2020 or "Feb 5–7" as one day. Suggestions shows an email's dates together, each card editable, with **Add all**; All mail → Add to Orbit shows a card per date (Remove, Another date, **Add all**). Events now have a Priority field in these forms. **2026-12-09:** tables of dates (ISDD "Important dates": a row with no keyword or colon) are read too, each card named after its row. Tests: 270 unit/service + inbox e2e. Migration `0011_calendar_suggestions`. Tests: 266 unit/service.

## Phase 8a — what exists now

- Security review: every route handler, server action (all through a guarded `run()`) and page checks the session + allowlist or a secret/OAuth token; no secrets reach the client (only the VAPID public key); no `dangerouslySetInnerHTML`; emails/Telegram escape HTML; OAuth state/PKCE, CIMD origin allowlist, constant-time secret compares were already in place. `npm audit --omit=dev`: 4 moderate, all in build tooling bundled by better-auth (`drizzle-kit` → old `esbuild` dev-server issue, not reachable at runtime); `shadcn` moved to devDependencies.
- Hardening: security headers + no `X-Powered-By` (`next.config.ts`), rate limits (`src/lib/rate-limit.ts`) on all session-less endpoints + Better Auth's limiter, error pages (app, global, 404) that show only an error reference.
- Fix: a ticked item stayed looking done after a quick Undo (stale optimistic state in `item-row.tsx`); found via an intermittent Playwright failure.
- `README.md` (what it is, running locally, going live, Android battery tip, Claude, architecture, security, tests) and `docs/SETUP.md` → Phase 8 (GitHub private repo, Vercel env vars, Google redirect URIs, migrations, phone, scheduler, Telegram/Claude, troubleshooting). `vercel.json`: region `bom1`. Settings → Reminders shows the last daily run.
- Tests: 228 unit/service + 24 Playwright (headers, 404); browser suite passed 3 times in a row after making Settings tests wait for page load.

## Phase 7b — what exists now

- `src/server/services/llm-extractor.ts`: Claude Haiku 5.5 via `@anthropic-ai/sdk` 1.5.0 (`messages.parse` + zod schema, effort low), prompt with today's IST date, the sent date and the area slugs; output re-checked (future only, areas validated, unverifiable snippet → lower confidence); daily cap via `llm_usage`; null on off / cap / refusal / error → heuristic extractor. Settings → Gmail shows the switch and today's count only when `GMAIL_LLM_EXTRACTOR=1` + key.
- `src/server/services/email.ts` + `src/lib/email/mime.ts`: send to the connected Gmail's own address (needs `gmail.send`). Digest after a scan with new finds (each suggestion once; Settings switch, default on). Reminder channel `email` (Settings → Reminders → Also by email; always one combined email). Migration `0007_gmail_digest.sql`.
- Tests: 226 unit/service + 22 Playwright.

Verified: lint, typecheck, unit tests (fake model incl. cap/refusal/failure fallback, MIME, digest once, switch, reminder email), Playwright. **Not verified:** a real Anthropic API call (no key here; the user decides whether to pay for it) and real sending through Gmail.

## Phase 7a — what exists now

- Migration `0006_gmail_candidates.sql`: `candidates`, `gmail_filters`, `llm_usage` (for 7b).
- Gmail connect: `/api/google/connect?purpose=gmail` (same Personal-mode client; `gmail.readonly` + `gmail.send`); callback resets the cursor and runs the first scan (past week) after responding. Reconnect banner covers Gmail too.
- Pure logic with tests: `src/lib/gmail/message.ts` (payload → subject/sender/date/text, HTML → text, quoted replies dropped, thread link), `src/lib/extract/heuristic.ts` (keyword rules → deadline/event, chrono dates in IST, area guess, confidence, ≤ 3 per email, labels when several), `duplicates.ts` (title-word Jaccard + date within a day; dedupe key), `filters.ts`.
- Services: `gmail.ts` (scan, scan-if-due for the tick, filters), `candidates.ts` (add, list, count, approve as-is / edited, merge, reject, restore). Tick runs the scan last.
- UI: `/inbox` (cards: kind, confidence, area, date, the exact sentence, sender/subject, Open in Gmail, duplicate warning; Approve / Edit → Save and approve / Merge into any open item / Dismiss with Undo; Scan now), sidebar count, Settings → Gmail (status, scan interval 1–24 h, Scan now, Disconnect, Only read / Ignore rules by domain, address or words).
- Claude: `get_review_inbox`, `approve_candidate` (optional corrections), `merge_candidate`, `reject_candidate`.
- Tests: 217 unit/service (extractor on realistic college emails, Gmail parsing, duplicates, filters, scan with a fake Gmail incl. expired cursor and filters, approve/edit/merge/reject/restore) + 22 Playwright (inbox flow, Settings → Gmail).

Verified: lint, typecheck, unit tests, Playwright; screenshots of the inbox (desktop + phone), the edit form and Settings → Gmail. **Not verified:** a real Gmail account (needs the user's setup) and how well the heuristics do on the user's actual mail — tune keywords after a week of real use.

## Phase 6 — what exists now

- Packages: better-auth 1.7.21 → 1.7.26 (patch), `@better-auth/oauth-provider`, `@better-auth/mcp`, `@better-auth/cimd` (all 1.7.26), `@modelcontextprotocol/server` 2.4.0. No `mcp-handler`.
- Auth server (`src/server/auth.ts`): `jwt()`, `mcp()` (resource = `<app>/api/mcp`, login `/sign-in`, consent `/oauth/consent`), `cimd()` restricted to `MCP_CLIENT_ORIGINS` (claude.ai, claude.com). Migrations `0004_oauth_provider.sql` (jwks + oauth_* tables, RLS) and `0005_api_tokens.sql`.
- Discovery: `src/app/.well-known/[...path]/route.ts` → Better Auth (PRM at `/.well-known/oauth-protected-resource/api/mcp`, AS metadata at `/.well-known/oauth-authorization-server/api/auth`). Advertises CIMD, `none` client auth, S256, `offline_access`; no registration endpoint.
- Sign-in carries the OAuth request (`oauthProviderClient()` in `src/lib/auth-client.ts`; `proxy.ts` allows `/sign-in?sig=…`). Consent page `src/app/(auth)/oauth/consent` (client name/host, what it can do, Allow/Deny).
- `/api/mcp` (`src/app/api/mcp/route.ts`): personal token or Better Auth JWT (signature/issuer/audience/expiry) + allowlist + consent re-check. Tools (`src/server/mcp/tools.ts`): list_areas, add_task, add_event, list_items, get_upcoming, get_item, update_item, complete_item, delete_item, set_reminders. Dates via `src/lib/mcp/when.ts`.
- Settings → Claude: connector address + steps, Claude Code command, connected apps (Disconnect = revoke refresh tokens + delete consent, immediate), personal tokens (create once-shown, revoke).
- Tests: 190 unit/service (+ date reader, tokens) + 20 Playwright (personal-token tool round trip incl. errors and revoke; full OAuth: consent → code + PKCE → token → tools → refresh rotation → disconnect → 403 / refresh refused; Deny → access_denied; discovery docs). Vitest limited to 4 workers (PGlite start-up aborts under load).

Verified: lint, typecheck, unit tests (4 clean runs in a row), Playwright, production build; discovery documents and 401 challenge with curl; screenshots of the consent page (phone) and Settings → Claude. **Not verified:** a real Claude connector (claude.ai needs the deployed https URL; Claude Code against localhost needs the user's machine and `claude` CLI) and CIMD fetching of Claude's real metadata document.

## Phase 5b — what exists now

- `src/server/integrations/telegram.ts` (Bot API via fetch; fake via `globalThis.__orbitTelegram`), `src/server/services/telegram.ts` (6-char code, 15-min expiry, stored in `settings.telegram_link_code`; `handleUpdate` links on `/start CODE` and handles `done:<id>` / `snooze:<id>` taps from the linked chat only; `pollUpdates` for local dev; `registerWebhook` needs https + `TELEGRAM_WEBHOOK_SECRET`).
- `/api/telegram/webhook` (secret header, constant-time). The daily run sends to Telegram as a second channel with its own claims (HTML text, bullets for combined, buttons for single items, "Open Orbit" link on https). `notifyAll` (Google broke) also goes to Telegram when the channel is on.
- Settings → Telegram: link (code, Open in Telegram, I've sent it), on/off, test, unlink, webhook button when deployed.
- Tests: 175 unit/service + 16 Playwright.

Verified: unit tests with a fake Bot API (linking, expiry, reuse, polling, taps from the linked vs another chat, daily run with buttons, retry on failure, channel switch, HTML escaping); the webhook rejects missing/forged secrets. **Not verified:** a real bot (needs the user's BotFather token).

## Phase 5a — what exists now

- Rule (`src/lib/reminders/schedule.ts`): exactly the approved worked examples (3/8/20/45/60/90 days, tests). Overdue tasks daily; events never overdue; snooze skips days before the date; per-item `custom` / `daily_from` / `off`. **Repeating items default to the day before + the day itself** (the deadline rule would remind about occurrences weeks ahead every week) — told to the user.
- Daily run (`src/server/services/reminders.ts`): after the reminder time (IST), once per day: `reminder_runs` lock, per (item, day, channel) claim in `reminder_log`, combined message ("Orbit: 3 reminders (1 overdue)" + "A — overdue 2 days · B — due tomorrow 12:00 · …", opens Today) or one per item (Mark done / Snooze buttons). Nothing delivered → claims released, run `failed`, next tick retries. Crashed runs taken over after 10 min. Missed days are not replayed.
- Tick (`/api/cron/tick`, GET/POST, `Authorization: Bearer CRON_SECRET`, constant-time compare): series top-up, calendar pull, calendar push retries, reminders, purge. `vercel.json` has two backup crons (10:00 and 21:00 IST). pg_cron SQL (Vault secret + `net.http_post` every 15 min) is in `docs/SETUP.md` for after deploying.
- Push: `web-push` 3.6.7 (4.0 is ESM-only and two weeks old), `push_subscriptions` table, 404/410 removes a device. Service worker shows the notification (badge icon `public/icons/badge-96.png`) and posts the buttons to `/api/push/action` (session cookie). Google connection breaking (ok → needs_reconnect) sends one push.
- Settings → Reminders (time, combined, push on/off, rule constants with a live 3/8/20/45/90 preview) and → Notifications (turn on here, device list with remove, test notification, Android battery tip). Item panel → Reminders (mode + next dates).
- Migration `0003_reminders.sql` (`reminder_runs`, `reminder_log`, `push_subscriptions`). Env (optional): `CRON_SECRET`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.
- Tests: 168 unit/service + 15 Playwright.

Verified: lint, typecheck, unit tests, Playwright (tick auth + idempotency, Settings save/preview, item panel overrides), production build; the real `web-push` sender against a local HTTPS stand-in (VAPID header, aes128gcm body, 201/410 handling); the service worker's push handler via Chrome's DevTools protocol (correct title/body/buttons/badge). Screenshots of Settings and the item panel. **Not verified:** delivery to a real phone/laptop through Google's push service (needs the user's keys; phones need the deployed https URL), the notification buttons end to end, pg_cron on Supabase.

## Phase 4b — what exists now

- Pull (`pullCalendarChanges` in `calendar-sync.ts`, off by default; Settings → "Bring changes from Google Calendar back"): incremental `syncToken` on Orbit's calendar (full listing on first run, after switching it on, or when Google answers 410). Echoes of Orbit's own writes are skipped by etag. A moved/renamed event updates the item (title without "Due:"/"✓", times, all-day), without pushing back. A deleted event marks the item **dropped**, except finished items (just unlinked) and items changed in Orbit since the last push (event re-created). Both sides changed → newer edit wins (event `updated` vs item `updated_at`). Events made repeating in Google and events Orbit didn't create are ignored.
- When it runs: Settings → Sync now (pull, then push); after a Calendar page load (`after()`, at most every 5 minutes per server instance); from Phase 5 the tick.
- Other events (`listGoogleEventsInRange`, on by default; Settings → "Show my other Google events"): calendars ticked in Google Calendar (up to 10, read access is enough), minus Orbit's own; cached 2 minutes; failures show nothing. Calendar view: dashed, greyed pills in time order with Orbit's items, open in Google Calendar; phone: hollow dot + "From Google Calendar" list under the day.
- Pure rules in `src/lib/gcal/incoming.ts` (event → item patch, event → greyed entry).
- Tests: 134 unit/service + 12 Playwright.

Verified: lint, typecheck, unit tests, Playwright; Calendar month/week (desktop + phone) and Settings with a temporary fake Google calendar plugged into the local server (removed afterwards). **Not verified:** real Google round trip.

## Phase 4a — what exists now

- `docs/GOOGLE_SETUP.md`: account choice (personal Gmail recommended; how to test the college account), Personal-mode project, Calendar + Gmail APIs, `.env.local` values, connecting, checks, the 7-day problem with an options table, security (revoke, rotate secret), adding the Vercel URL later.
- Env (optional): `GOOGLE_INTEGRATION_CLIENT_ID`, `GOOGLE_INTEGRATION_CLIENT_SECRET`, `ENCRYPTION_KEY`. Without them the app runs and Settings says "not set up".
- Migration `0002_google_connections.sql`. `src/lib/crypto.ts` (AES-256-GCM, `v1.` prefix). `src/lib/gcal/event.ts` (pure item → event mapping). `src/server/integrations/google.ts` (OAuth + Calendar REST via fetch). `src/server/services/google.ts` (connections, token refresh, `needs_reconnect` on `invalid_grant`), `calendar-sync.ts` (`syncItems`, `syncDirty`, `ensureCalendar`, `chooseCalendar`), `settings.ts`.
- Every item write (create, update, status, delete, restore, repeat materialise, stop repeating) calls `syncItems(ids)`; failures never fail the write (status `error` → retried by `syncDirty`; broken access → `pending`).
- Event rules: task = "Due: <title>", 30-min block starting at the deadline, shown as free; event = its own times (1 h if no end); all-day = dates; done = "✓ " prefix; dropped/deleted/undated = event removed; series templates never synced, each occurrence gets its own event. Description = notes + "Open in Orbit" link. Pop-ups off by default; on = 60 min before / 09:00 the day before all-day.
- Routes `/api/google/connect` + `/callback`; Settings → Google Calendar (connect, status, Sync now, Disconnect, pop-up switch, calendar picker); reconnect banner on every page; "Synced to Google Calendar" line in the item sheet.
- Tests: 120 unit/service (crypto, event mapping, sync against a fake Calendar API on PGlite) + 12 Playwright (connect redirect params, forged state, cancelled consent).

Verified: lint, typecheck, unit tests, Playwright; Settings in all three states (not connected / connected / needs reconnect) on desktop and phone via screenshots. **Not verified:** a real Google round trip (needs the user's Google project).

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

## Decisions made in Phase 8a

- No script-src Content Security Policy (would need per-request nonces through Next's rendering); the XSS surface is covered by React escaping, no raw HTML, and server-only data access. Clickjacking/base/object/form-action are locked down.
- Rate limits are in-memory per instance (no Redis/KV): best-effort on serverless, acceptable because every endpoint also authenticates.
- Deployment is the user's action (their accounts); the guide is written so they can do it alone, and nothing is published without their go-ahead.

## Decisions made in Phase 7b

- Model `claude-haiku-5-5` (brief: small, cheap model) at low effort; the AI extractor is a fallback-safe add-on: any failure or refusal uses the free extractor.
- `@anthropic-ai/sdk` pinned to 1.5.0 (newer releases were 1–4 days old).
- Email goes through the user's own Gmail (`gmail.send`), not Resend: one less account. Reminder emails are always one combined email per day.
- The digest goes out after any scan that found something, listing only suggestions not emailed before.

## Decisions made in Phase 7a (details in `CLAUDE.md`)

- Phase 7 split: 7a (inbox + free extractor) / 7b (AI extractor, digest and reminder emails).
- Gmail connection asks for `gmail.send` too, now, so 7b doesn't need a second consent.
- Email dates are read as the nearest match (not "always future" like quick add): an email saying "held on 10 Nov" on 20 Nov is the past one, and is skipped.
- Only sentences containing a keyword are read, which keeps footers and signatures out; at most 3 suggestions per email.
- Merge keeps the item's own date (only an undated item takes the email's) and adds the Gmail link + sentence.
- Only the subject, sender, date, the one sentence and the thread link are stored, never the full email.

## Decisions made in Phase 6 (details in `CLAUDE.md`)

- Better Auth's dedicated `@better-auth/mcp` + `@better-auth/cimd` (official, same version) instead of the old `mcp()` plugin; CIMD only, dynamic client registration off, client metadata only fetched from claude.ai / claude.com.
- `@modelcontextprotocol/server`'s own `createMcpHandler` instead of `mcp-handler`.
- Disconnect is immediate: the MCP route requires a live consent for the token's app, not just a valid JWT.
- Personal tokens kept as a fallback for Claude Code/scripts (hashed, shown once).
- No inbox tools yet (Phase 7 adds them with the inbox).

## Decisions made in Phase 5b

- Linking without a webhook works by polling `getUpdates` from Settings ("I've sent it"), so Telegram is usable before deploying; the webhook is registered from Settings once on https.
- Each channel claims its own `reminder_log` rows, so a Telegram failure retries only Telegram.

## Decisions made in Phase 5a (details in `CLAUDE.md`)

- Schedule approved as is (weekly checkpoints for long deadlines kept).
- Repeating items default to "day before + day of" reminders (exception to the rule, see `docs/REMINDERS.md`).
- At most once over at least once: a reminder that reached any device is never re-sent; one that reached none is retried by the next tick.
- Notification buttons use the session cookie instead of signed tokens (simpler; a signed-out device just opens the app).
- Phase 5 split: 5a (push) / 5b (Telegram); the reminder email moves to Phase 7 with the Gmail connection.
- `web-push` 3.6.7, not 4.0.

## Decisions made in Phase 4b (details in `CLAUDE.md`)

- An event deleted in Google Calendar marks the item **dropped**, not deleted: still listed under Done, reversible by setting it back to To do. Finished items stay finished.
- Pull is opt-in (the brief calls it optional); showing other events is on by default (the brief says "optionally … greyed out"; it's read-only and harmless).
- No cron yet, so pulls happen on "Sync now" and Calendar page loads until Phase 5's tick.
- Only Orbit's own events are imported; events created directly in Google stay there (shown greyed out).

## Decisions made in Phase 4a (details in `CLAUDE.md`)

- Integrations use a separate **Personal-mode** Google Cloud project (2025+ Google Auth Platform feature): no verification, no unverified-app screen, no 7-day refresh-token expiry, but only the creating account can authorise. Sign-in keeps its own External/Testing client (basic scopes are exempt from the 7-day rule). Recommended account: personal Gmail (college Workspace admins can block third-party Gmail/Calendar access; "Internal" needs college IT).
- Plain `fetch` against Google's REST endpoints instead of `googleapis` (huge package, four endpoints needed; easier to fake in tests).
- Scopes: `calendar.app.created` (make the Orbit calendar), `calendar.calendarlist.readonly` (picker), `calendar.events` (write to a chosen calendar; read other events in 4b).
- Sync is inline after each write (concurrency 4) instead of a queue; bulk jobs (back-fill after connecting, pop-up toggle) run in `after()`.
- Switching calendar or Google account: Orbit's events are deleted from the old calendar (when still reachable) and re-created in the new one.
- Disconnect leaves existing events in Google Calendar (said in the confirm dialog).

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

Phase 4 (Google Calendar) — click-by-click in `docs/GOOGLE_SETUP.md`:
- [ ] Decide the integration account (personal Gmail recommended).
- [ ] Create the Personal-mode project, enable Calendar + Gmail APIs.
- [ ] Add `GOOGLE_INTEGRATION_CLIENT_ID`, `GOOGLE_INTEGRATION_CLIENT_SECRET`, `ENCRYPTION_KEY` to `.env.local`; restart.
- [ ] Settings → Connect Google Calendar; run the checks in step 6.

Phase 5 (reminders) — click-by-click in `docs/SETUP.md` → Phase 5:
- [ ] Generate VAPID keys and `CRON_SECRET` into `.env.local`; restart.
- [ ] Settings → Notifications → Turn on notifications here → Send test notification.
- [ ] After deploying (Phase 8): Supabase pg_cron job; `CRON_SECRET` in Vercel.

Phase 5b (optional Telegram) — `docs/SETUP.md` → Phase 5b:
- [ ] Create a bot with @BotFather, put `TELEGRAM_BOT_TOKEN` in `.env.local`, link it from Settings.
- [ ] After deploying: `TELEGRAM_WEBHOOK_SECRET` in Vercel, then Settings → Connect buttons (webhook).

Phase 6 (Claude) — `docs/SETUP.md` → Phase 6:
- [ ] Optional now: `claude mcp add --transport http orbit http://localhost:3000/api/mcp`, then `/mcp` → Authenticate → Allow.
- [ ] After deploying: Claude → Customize → Connectors → Add custom connector with the https address.

Phase 7 (Gmail) — `docs/GOOGLE_SETUP.md` → Gmail (Phase 7):
- [ ] Forward college mail to the integration account (if it's the personal Gmail).
- [ ] Settings → Gmail → Connect Gmail; check the Review inbox; optionally add Only read / Ignore rules.

Phase 7b (optional) — `docs/SETUP.md` → Phase 7b: Anthropic API credits + key in `.env.local` with `GMAIL_LLM_EXTRACTOR=1`, then Settings → Gmail → AI extractor. Reminder email: Settings → Reminders → Also by email.

Later: Vercel project (Phase 8, or earlier for testing push on the phone), VAPID keys (Phase 5, generated by a command), Telegram bot via @BotFather (Phase 5, optional), Anthropic API key (Phase 7, optional).

## Env vars

In use: `DATABASE_URL` (+ optional `DATABASE_POOL_MAX`), `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAILS`, and (optional, Phase 4) `GOOGLE_INTEGRATION_CLIENT_ID`, `GOOGLE_INTEGRATION_CLIENT_SECRET`, `ENCRYPTION_KEY`, (optional, Phase 5) `CRON_SECRET`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` (documented in `.env.example`).
