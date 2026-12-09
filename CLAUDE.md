# Orbit — personal task & deadline tracker

Single-user productivity web app (PWA) for one BITS Pilani student: tasks, deadlines and events, Google Calendar sync, once-a-day reminders, Gmail date extraction into a review inbox, and a remote MCP server so Claude can drive it.

**New session? Read this file, then `PROGRESS.md`, then continue with the next phase listed there.**
The full product brief is `claude-code-prompt-tracker.md` (the source of truth for requirements). Details live in:

- `docs/SCHEMA.md` — database schema
- `docs/API.md` — HTTP routes, server actions, MCP tools
- `docs/REMINDERS.md` — the reminder schedule rule with worked examples
- `docs/SETUP.md` — click-by-click account/key setup for the user (grows each phase)

## Working rules (from the brief — non-negotiable)

1. Work in phases. **Standing go-ahead (user, 2026-11-19):** carry on into the next phase without asking. Still stop and ask before publishing anything where other people can reach it (deploying to Vercel or any public URL, public repos, shared links), and when a phase needs the user to act (account setup, secrets).
2. End of every phase: lint + typecheck + tests green → `git commit` → update `PROGRESS.md` → short summary + list of manual steps for the user → continue with the next phase (see rule 1).
3. Keep this file current. Another model must be able to continue from `CLAUDE.md` + `PROGRESS.md` alone.
4. Split a phase (4a/4b) if it won't fit one session, and say so.
5. No over-engineering, free tiers only, boring libraries. **Check current docs** for Google APIs, MCP, Next.js, Better Auth, web push — these moved a lot in 2026 (see "Version notes").
6. Never commit secrets. `.env.local` + fully documented `.env.example`.
7. If a requirement is impossible or a bad idea, say so and propose the closest alternative. Never silently skip.

## Stack (installed 2026-11-12: next 16.4.6, react 19.3, better-auth 1.7.21, drizzle-orm 0.45, tailwind 4.3, zod 4.6, vitest 5.1)

| Concern | Choice | Notes |
|---|---|---|
| Framework | Next.js 16 (App Router) + TypeScript strict | `proxy.ts` replaces `middleware.ts` in v16 |
| UI | Tailwind CSS 4, shadcn/ui, `motion` (Framer Motion), lucide-react | Geist Sans/Mono via `next/font` |
| DB | Supabase Postgres (free) + Drizzle ORM (`pg` driver) + drizzle-kit migrations | Server-side connection only, via the Supabase pooler |
| Auth | **Better Auth** (Google provider + allowlist, passkey plugin, session list/revoke) | Deviation from the brief's Auth.js — see Decisions |
| Validation | Zod 4 everywhere (forms, actions, routes, MCP tool inputs) | |
| Dates | `chrono-node` for NL parsing, `date-fns` + `@date-fns/tz` | Store UTC, display/parse in `Asia/Kolkata` |
| Google | Plain `fetch` to the Calendar/Gmail REST APIs (no `googleapis`) | Separate OAuth connect flow + Personal-mode project, apart from sign-in |
| Push | `web-push` (VAPID) + hand-written service worker `public/sw.js` | Serwist dropped in Phase 3 (not needed) |
| MCP | `@modelcontextprotocol/server` v2 (`createMcpHandler`) + Better Auth `@better-auth/mcp` / `@better-auth/cimd` | Streamable HTTP at `/api/mcp`; no `mcp-handler` (the SDK has its own handler; mcp-handler adds OpenTelemetry peers) |
| LLM (optional) | `@anthropic-ai/sdk` 1.5.0, `claude-haiku-5-5`, `messages.parse` + zod structured output | Behind `GMAIL_LLM_EXTRACTOR=1` + Settings switch, daily cap, falls back to the heuristic extractor |
| Email | **None.** Orbit never sends email (user's rule, 2026-12-03); reminders are push + Telegram | Gmail access is read-only |
| Tests | Vitest (unit), Playwright (a few smoke tests) | |
| Hosting | Vercel Hobby | |
| Package manager | npm | pnpm isn't installed; not worth adding |

## Architecture

```
Browser / PWA ──► Server Components + Server Actions ─┐
Claude (MCP)  ──► /api/mcp (OAuth or bearer token) ───┼─► src/server/services/*  ──► Drizzle ──► Postgres
Schedulers    ──► /api/cron/* (CRON_SECRET) ──────────┘        │
                                                               ├─► Google Calendar sync
                                                               ├─► reminder schedule (pure fn)
                                                               └─► push / Telegram / email
```

**The one rule that matters:** every mutation — UI, MCP, Gmail approval, cron — goes through `src/server/services/`. Services own validation (Zod), DB writes, calendar sync and reminder recomputation. Route handlers, server actions and MCP tools are thin adapters and never touch Drizzle directly. This is what guarantees "added through Claude ⇒ calendar event + reminders happen automatically".

### Key decisions

- **Cache Components is off** (`next.config.ts`). `create-next-app` 16.4 turns on `cacheComponents` + `partialPrefetching`; every Orbit page is per-user and dynamic, so that model only adds Suspense/`use cache` ceremony. Pages are plain dynamic Server Components. Don't re-enable without a reason.
- **Lazy singletons, not import-time side effects:** `env()`, `db()` and `auth()` are functions that build on first call. Lint, typecheck, tests and `next build` therefore work without `.env.local`. `getUser()` reads `headers()` *before* touching `auth()` so the build marks private routes dynamic instead of trying to prerender them.
- **Auth helpers** (`src/server/auth.ts`): `getUser()` → user or null (request-cached); `requireUser()` throws `UnauthorizedError` (actions, route handlers, MCP tools); `requireUserOrRedirect()` for pages/layouts, redirecting to `/sign-in?error=signed_out`. `proxy.ts` lets `/sign-in?error=…` through even with a cookie, which is what prevents a redirect loop on a stale cookie.
- **Passkeys are deferred** to the Settings work (with the devices list). Adding the plugin later is one small migration.
- **Items (Phase 2a):** horizon thresholds and all-day rules live in `src/lib/horizon.ts` / `src/lib/quick-add/parse.ts` (all-day = midnight IST; a time range = event). `getDashboard`/`listItems` fetch open items and partition in JS — fine for one user. Server actions return `ActionResult` (`{ ok: true, data } | { ok: false, error }`) and call `revalidatePath("/", "layout")`. The edit sheet lives in `ItemSheetProvider` (app layout) and is opened with `useItemSheet().open(item)` or `.openById(id)`; it mirrors the open item into `?item=<id>` with `window.history.replaceState(null, …)` — the state **must be `null`**, otherwise Next ignores the change and drops the param on the next refresh.
- **Calendar / PWA (Phase 3):** calendar grids are pure functions on IST dates (`src/lib/calendar.ts`, Monday-first); the page reads `?view=&date=`. The service worker is registered only in production (`NEXT_PUBLIC_SW_IN_DEV=1` to try it in dev); `proxy.ts` lets `/offline` and `*.js` through without a session. Check the SW with `npm run build` then `E2E_PROD=1 npx tsx e2e/server.ts`. Swipe gestures are enabled only for `(pointer: coarse)`.
- **Google Calendar (Phase 4a):** integrations use their own Personal-mode Google project (`GOOGLE_INTEGRATION_CLIENT_ID/SECRET`, optional env; sign-in keeps `GOOGLE_CLIENT_ID`). Google calls are plain `fetch` in `src/server/integrations/google.ts`. Every item write ends with `syncItems(ids)` (`src/server/services/calendar-sync.ts`), which reads the row as it is now and creates/updates/deletes the event — idempotent, never throws. Sync bookkeeping is written with `updatedAt: row.updatedAt` and a `date_trunc('milliseconds', updated_at)` guard (JS ms vs Postgres µs), so `updated_at > gcal_synced_at` reliably means dirty. Tests install a fake `CalendarClient` on `globalThis.__orbitCalendarClient`. Event mapping rules live in `src/lib/gcal/event.ts`; incoming rules (Google → item, greyed external events) in `src/lib/gcal/incoming.ts`.
- **Google pull (Phase 4b):** `pullCalendarChanges` (opt-in, `settings.gcal_import_enabled`) uses the connection's `calendar_sync_token`; it writes items directly (stamping `updated_at` = `gcal_synced_at`) so pulled edits aren't pushed back. Deleted event ⇒ item `dropped`. Conflicts: newer of event `updated` / item `updated_at` wins. `listGoogleEventsInRange` feeds the Calendar view (`settings.show_gcal_events`). To screenshot those without Google, a throwaway `src/instrumentation.ts` can install a fake `CalendarClient` on `globalThis.__orbitCalendarClient` — never commit it.
- **Reminders (Phase 5a):** rule = `src/lib/reminders/schedule.ts` (pure, approved examples are tests); run = `runDailyReminders` in `src/server/services/reminders.ts`, called only via `runTick` (`src/server/services/tick.ts`) from `/api/cron/tick`. Exactly-once = `reminder_runs` (unique date) + `reminder_log` (unique item/day/channel, claimed *before* sending; released only if nothing was delivered). Repeating series default to `custom` `[1]` reminders (`SERIES_REMINDERS`). Push goes through `sendPushToAll` (`services/notify.ts`); tests install a fake sender on `globalThis.__orbitPushSender`. `web-push` is pinned to 3.6.x (4.0 is ESM-only). The service worker can be exercised with Chrome DevTools' `ServiceWorker.deliverPushMessage` (`NEXT_PUBLIC_SW_IN_DEV=1`); headless Chrome won't actually display notifications, so record `showNotification` calls instead.
- **Telegram (Phase 5b):** `src/server/services/telegram.ts`; the linked chat id lives in `settings.telegram_chat_id` and is the only chat whose button taps are honoured. Locally there's no webhook, so linking/taps are picked up by `pollUpdates` (Settings → "I've sent it"); `getUpdates` stops working once a webhook is set. Tests fake the Bot API with `globalThis.__orbitTelegram`. `services/notify.ts` imports `./telegram` lazily (import cycle via items → calendar sync → google).
- **MCP (Phase 6):** Orbit is its own OAuth 2.1 authorization server: `jwt()` + `mcp({ loginPage: "/sign-in", consentPage: "/oauth/consent", resource: <app>/api/mcp })` + `cimd()` in `src/server/auth.ts` (issuer = `<app>/api/auth`, `disabledPaths: ["/token"]`). Clients identify with Client ID Metadata Documents only from `MCP_CLIENT_ORIGINS` (claude.ai/claude.com, `src/lib/config.ts`); dynamic registration is off. `/.well-known/[...path]` passes discovery requests to `auth().handler`. `/api/mcp` accepts Better Auth JWTs (`requireMcpAuth`, then allowlist + consent re-check, so Settings → Disconnect is immediate) or personal `orbit_…` tokens (`api_tokens`, SHA-256). The sign-in page's auth client has `oauthProviderClient()`, which carries the signed OAuth request through Google sign-in so authorization resumes; `proxy.ts` lets `/sign-in?sig=…` and `/.well-known/*` through. Tools live in `src/server/mcp/tools.ts` and only call services (`source: "claude"`). Testing OAuth locally: create a client with `POST /api/auth/oauth2/create-client` (needs an `Origin` header and, for a loopback redirect, `application_type: "native"`), and call the token/MCP endpoints from a cookie-free request context (cookies trigger Better Auth's origin check). mcp() keeps a 30 s refresh-token replay window by default.
- **Gmail → Review inbox (Phase 7a):** `scanGmail` (`src/server/services/gmail.ts`) reads new mail via Gmail's history API from `google_connections.gmail_history_id` (first scan / expired cursor → search `newer_than:7d` / `3d`), max 90 messages per scan (Google allows this project ~115 reads/min; on a 403/429 quota error the scan keeps what it read and retries next tick; a backlog keeps the newest and the cursor moves on), skips only sent/draft/spam/trash (`GMAIL_SCAN_QUERY`/`labelsAllowReading` in `src/lib/extract/filters.ts`) — it reads Promotions/Social/Forums too but keeps those only when `looksUseful` (`src/lib/extract/relevance.ts`: campus senders always; otherwise keyword scoring — courses/internships/competitions/deadlines vs sales/deals/social pings, subject counts double, needs ≥ 2 and more than the noise). User, 2026-12-05: the BITS inbox shows one list without tabs, so skipping categories hid useful mail (MathWorks, Unstop) — but they don't want every promo either. Dropped mail isn't stored or scanned for dates. **External mail** (sender not in `CAMPUS_DOMAINS`, matching Gmail's Workspace "External" tag) is stored and tagged `External` in All mail (`MailRow.external`) but never run through the extractor, so never suggested (user, 2026-12-05); Add to Orbit still works on it, applies `gmail_filters` (`src/lib/extract/filters.ts`: block wins; allow rules restrict), runs the extractor, and `addCandidates` stores finds (dedupe key per message+title+date; skips one similar to a pending candidate; flags `duplicate_of_item_id`). Extractors implement `Extractor` (`src/lib/extract/types.ts`); the heuristic one (`src/lib/extract/heuristic.ts`) reads the whole email and keeps a date when its own clause (split on `| ; •`), else its sentence, has a keyword, or it sits on a labelled line ("Abstract submission: 15 Jan") or a table row (label + date on one line, or the label on the line above a date-only line — `isShortLabel`: ≤ 7 words, no `.!?,`, not ending in a preposition; a date chrono reads as "on 2 Dec" is a sentence, not a row); up to 8 per email, titled `<subject> — <kind>` (the words before the date when two are the same kind). `forDateParsing` rewrites "Dec 20" → "20 Dec" (chrono read 20 as the year) and "5–7" → "5-7" (chrono only knows hyphen ranges). It parses with chrono **without** `forwardDate` (emails mention past dates) and rolls a bare weekday forward. **Several dates from one email (user, 2026-12-08):** Suggestions groups an email's pending finds (`CandidateGroup`, cards open for editing, "Add all" = `approveCandidates`, all validated before any is added); All mail → Add to Orbit shows one card per date (`emailDraft` = pending finds + a fresh `findDatesInEmail` read, deduped by type+day) with Remove / Another date / "Add all" (`addFromEmail` takes a list). `ItemFields` shows Priority for events too. Approve/merge go through the items service (`source: "gmail"`, Gmail link + snippet in notes/links). Tests fake Gmail with `globalThis.__orbitGmailClient`; the e2e server seeds a Gmail connection + 3 suggestions per Playwright project.
- **Phase 7b:** the optional AI extractor (`src/server/services/llm-extractor.ts`) uses `@anthropic-ai/sdk` 1.5.0 (pinned: newer releases were days old), `client.messages.parse` + `zodOutputFormat`, model `claude-haiku-5-5` (the brief asks for a small cheap model) at `effort: "low"`; a refusal or any failure returns null and the scan falls back to the heuristic extractor. It runs only with `GMAIL_LLM_EXTRACTOR=1` + `ANTHROPIC_API_KEY` + Settings switch, and within `GMAIL_LLM_DAILY_CAP` (`llm_usage`). Output is re-checked: past dates dropped, unknown areas nulled, a snippet not found in the email costs 0.3 confidence. Tests fake the model with `globalThis.__orbitLlm`. **Orbit never sends email** (user's rule, 2026-12-03): the digest, the `email` reminder channel, `services/email.ts` and `lib/email/mime.ts` were deleted (migration `0008_no_email`; the `reminder_channel` enum keeps an unused `email` value). Gmail scope is `gmail.modify` (needed for read/unread; it includes reading). Because Google's modify scope could also send, the guarantee lives in `assertAllowedGmailCall` (`integrations/google.ts`): GETs (never `/send` or `/drafts`) plus one write, `POST /messages/{id}/modify` with exactly `{addLabelIds|removeLabelIds: ["UNREAD"]}`; a unit test lists refused calls. `buildAuthUrl` no longer sends `include_granted_scopes`, so old grants don't ride along.
- **All mail (8b):** the scan stores every email it reads (after `labelsAllowReading`, before the user's filters) in `emails` (`saveEmail`: subject, sender, preview, unread, attachments, picture count, `mostlyPicture`; summary from `summariseGmailMessage` in `src/lib/gmail/message.ts`). After each scan `refreshUnread` mirrors Gmail's UNREAD (one `is:unread newer_than:60d` list) and deletes rows older than `EMAIL_KEEP_DAYS` (60). `/inbox?tab=mail` (`components/inbox/mail-list.tsx`): opening = `openEmail` (fetch body from Gmail as text + mark read in Orbit, and in Gmail when `canMarkRead(conn)` i.e. the connection has `gmail.modify`); otherwise a Reconnect banner. Bodies are never stored. "Open in Gmail" is the direct `#all/<thread id>` link (`gmailThreadUrl`) everywhere — the user confirmed it lands on the email (a Message-ID search detour was tried and reverted). Suggestions whose email isn't in `emails` (found in a previously connected Gmail, e.g. forwarded copies in the personal mailbox) are matched to the same email in `emails` (subject, ±2 days) and re-pointed to it in `candidateUrls`; with no match they get a `#search/subject:"…"` link, and "Show full email" on a 404 finds the same email in this mailbox by subject ±2 days and re-points the candidate (`findBySubject`). "Add to Orbit" on an opened email = `emailDraft` (prefill from a pending candidate, else the subject) + `addFromEmail` (items service, email link, undated task allowed via `emailItemSchema`, resolves that email's pending candidates). All mail pages 100 at a time (`listEmails({ before: {sentAt, id} })`, "Show older emails"). Older mail is back-filled by `backfillEmails` from the tick, only in ticks where no scan ran: 80 emails per tick (`after:`/`before:` unix-second search walking back from the oldest seen, `google_connections.gmail_backfill_before`), until 60 days back (`gmail_backfill_done`, migration `0010`); reconnecting restarts it. It runs on the server because the BITS Gmail client's secret lives only in Vercel (a local backfill script gets 401).
- **Calendar suggestions (8b, 2026-12-06):** `refreshCalendarSuggestions` (`services/calendar-suggestions.ts`; once a day in the tick, gated by `dailyRunPending` = reminder time reached and today's reminder run not done, so it runs just before reminders; plus Scan now) reads every upcoming event (no end date: `listEvents` without `timeMax` = unexpanded, up to 5000) in the user's own writable calendars except Orbit's and stores single upcoming events as `calendar_suggestions` (rule in `suggestionFromEvent`, `src/lib/gcal/incoming.ts`: no recurring instances, cancelled, past or Orbit-tagged events). Pending rows follow Google; deletion of unseen rows is skipped if any calendar failed to read. Adding = `createItem` with `source: "gcal"` + `source_ref = event_key`; `isSyncable` returns false for `gcal` items, so they never get a copy in Orbit's calendar, and `listGoogleEventsInRange` hides events in `addedEventIds()`. **Two-way edits (user, 2026-12-06):** Orbit → Google: `syncRow` routes `gcal` items to `syncOwnEvent` (GET the event, PATCH only changed title/date-time/notes via `ownEventPatch` in `lib/gcal/event.ts`; an empty note never wipes the description; done/dropped/deleted items and events deleted in Google are left alone — deletes never sync either way). Google → Orbit: `pullOwnEvents` in the daily refresh (etag differs and `updated` > `gcal_synced_at`; newer side wins; writes stamp `updated_at = gcal_synced_at`). Adding stores the event's description (HTML → text, `descriptionToText`) as notes and its etag; edits made while adding are pushed. Shown in Inbox → Suggestions above email finds (`components/inbox/calendar-suggestions.tsx`); counted in the Inbox badge.
- **College Gmail (8b):** Gmail is connected to the BITS account through its own Personal-mode client (`GOOGLE_GMAIL_CLIENT_ID/SECRET`, project owned by the BITS account); Calendar stays on the personal integration client. Disconnecting Calendar leaves its events in Google; on reconnect `relinkCalendarEvents()` (callback, before `syncDirty`) links them back by `extendedProperties.private.orbitItemId` and deletes extra copies, so a reconnect never duplicates events.
- **Hardening (Phase 8a):** security headers in `next.config.ts` (frame-ancestors none, nosniff, HSTS, referrer, permissions; no script-src CSP — Next's inline scripts would need nonces), `poweredByHeader: false`. In-memory per-instance rate limits (`src/lib/rate-limit.ts`, `limitRequest(request, route, perMinute)`) on `/api/mcp` (120), `/api/cron/tick` (20), `/api/telegram/webhook` (60), `/api/push/action` (30), `/api/google/connect` (10); Better Auth's own limiter (60/min, production only). Error UI: `(app)/error.tsx`, `global-error.tsx`, `not-found.tsx` via `src/components/error-view.tsx` (Next 16.4 boundary props are `{ error: unknown, retry }` — not `reset`; show only `error.digest`). `vercel.json` pins functions to `bom1` (Mumbai, next to Supabase). Item rows keep their optimistic tick only for the item version it was made on (`tickedOn === updatedAt`), so an Undo can't leave a row looking done.
- **Go-live fixes (Phase 8b):** the installed PWA sat on its splash screen until the app layout's queries finished, so `src/app/loading.tsx` paints a logo at once and the layout runs its queries in parallel. **The DB driver is `pg` (node-postgres) + `drizzle-orm/node-postgres`, not postgres.js:** on Vercel a paused instance reused sockets the Supabase pooler had dropped and queries hung for good (pages loaded once, then never on reload). `attachDatabasePool` from `@vercel/functions` (pinned 3.10.6) closes idle connections before the pause and only supports `pg`; the pool also has a 5 s idle timeout, connect/query timeouts and an `error` handler (`src/server/db/index.ts`). The Playwright `page` fixture waits for `networkidle` after every `goto` (streamed pages hydrate after `load`). "Show full email" (`getCandidateEmail` → `src/components/inbox/full-email.tsx`) fetches the message from Gmail on demand and renders it as React text only — never HTML — and stores nothing; it isn't in the Playwright suite because the e2e server has no fake Gmail (a real fetch would hit Google with dummy keys).
- **Board / palette (Phase 2b):** Board uses `@dnd-kit/core` (Mouse + Touch long-press + Keyboard sensors; pass `id={useId()}` to `DndContext` or hydration warns). The command palette (`CommandPaletteProvider`, app layout) owns the global shortcuts (Ctrl/⌘+K, N, G+key, ?), ignored while typing or when any dialog is open. It runs cmdk with `shouldFilter={false}` and a controlled selection that resets to the first row whenever rows change; row order decides what Enter does (matching items → a view whose name you typed → Add).

- **Better Auth instead of Auth.js.** Auth.js v5 is still beta (`5.0.0-beta.32`) and in maintenance mode under the Better Auth team; stable `next-auth` is v4. Better Auth is stable, and gives three brief requirements nearly for free: passkeys, a signed-in-devices list with revoke (DB sessions), and an `mcp()` plugin that makes the app an OAuth 2.1 authorization server for the MCP connector. *Verify the plugin APIs against better-auth.com docs at the start of Phases 1 and 6 — the MCP/OAuth-provider plugin was being reorganised across 1.7/1.8.*
- **Allowlist enforced three times:** (a) in Better Auth's user-creation/sign-in hook (reject non-`ALLOWED_EMAILS`), (b) `proxy.ts` as a cheap optimistic redirect only, (c) `requireUser()` called at the top of every server action, route handler and MCP tool — it re-checks the session **and** the allowlist. Never rely on `proxy.ts` alone (there was a proxy-bypass advisory in Next <16.2.6).
- **Sessions:** DB-backed, 90-day expiry with sliding refresh. Settings shows them (user agent, last seen) with a revoke button.
- **RLS:** all app access is server-side through a direct Postgres connection, so RLS is defence-in-depth: enable RLS on every table with **no policies**, which makes the Supabase anon/PostgREST API return nothing. The Supabase JS client and anon key are not used at all.
- **Google sign-in ≠ Google integrations.** Sign-in asks only for `openid email profile`. Calendar and Gmail are connected later from Settings through a separate OAuth flow (`access_type=offline`, `prompt=consent`, incremental scopes), possibly with a *different* Google account (college Workspace may block third-party Gmail access — resolved in Phase 4's `docs/GOOGLE_SETUP.md`). Refresh tokens are stored AES-256-GCM encrypted with `ENCRYPTION_KEY`. `invalid_grant` ⇒ mark integration `needs_reconnect`, show a banner, push a notification.
- **Scheduling — two layers.** Vercel Hobby cron runs each job at most once a day and only to the hour (fires anywhere within ~59 min). So:
  - *Primary:* Supabase `pg_cron` + `pg_net` POSTs to `/api/cron/tick` every 15 min with `CRON_SECRET`. The tick handler decides what is due: the daily reminder run (when local time ≥ the configured reminder time and today's run isn't logged), the Gmail scan (every N hours), calendar pull-sync, recurrence materialisation.
  - *Backup:* one Vercel daily cron hitting the same endpoint, so a paused/misconfigured `pg_cron` still produces the day's reminders (late, never twice).
  - Everything is idempotent: `reminder_runs` (one row per local date) + `reminder_log` (unique per item/date/channel). The run also catches up missed days by sending *today's* state only — never a backlog of old notifications.
  - The daily DB traffic also keeps the free Supabase project from pausing (it pauses after ~1 week of inactivity).
- **Reminders:** one pure function `computeReminderDates()` in `src/lib/reminders/schedule.ts`, constants overridable from Settings. Dates are computed on the fly from `(created_at, due_at, config)` — not stored — so changing a deadline needs no recompute step. Rule and worked examples: `docs/REMINDERS.md`. **Phase 5 must show the user the schedule for 3/8/20/45/90 days and get approval before wiring.**
- **Horizon** is computed (`today` / `week` / `month` / `long`) from the due date in IST at read time; `items.horizon_pin` overrides it. Nothing to migrate as time passes.
- **Recurrence (built in 2b):** an item with an RRULE is a hidden *series template* (`rrule` set; filtered out of every read); concrete occurrences (`series_id` + `occurrence_on`) are materialised as normal items for 8 weeks ahead (`SERIES_WINDOW_DAYS`) on create and, from Phase 5, by the tick via `materialiseAllSeries()`. Each occurrence has its own status, checklist, reminders and calendar event. Rules are a small RFC 5545 subset parsed/expanded by `src/lib/recurrence.ts` on IST dates (no library). `stopRepeating` soft-deletes the template + later open occurrences; `applyToFutureOccurrences` copies an occurrence's details and time of day onto the template and later open ones (uses `writeItemUpdate`, because `getItem` hides templates).
- **Deletes are soft** (`deleted_at`) to support toast-undo; the daily tick hard-deletes rows older than 30 days.
- **MCP auth (built in Phase 6):** Claude's connectors (web, desktop, mobile, Claude Code) use OAuth with PKCE S256; they prefer CIMD when the server metadata advertises `client_id_metadata_document_supported` + `none` auth (Orbit does), else DCR (off here). Callback `https://claude.ai/api/mcp/auth_callback`; Claude Code uses a loopback callback on any port (Better Auth matches loopback ports agnostically). The protected-resource `resource` must equal the URL the user types; Claude uses only the first `authorization_servers` entry and refreshes reactively on 401 / up to 5 min before expiry. Static bearer headers are a limited beta for org Owners, so personal tokens are for Claude Code/scripts only. Never tokens in URLs.
- **Gmail candidates never enter the tracker directly.** Extractors implement one interface (`extract(email) → Candidate[]`); heuristic is default, LLM is opt-in. Everything lands in `candidates` with status `pending`.
- **Timezone:** DB stores `timestamptz` (UTC). All "what day is it" logic uses `Asia/Kolkata` via helpers in `src/lib/time.ts`. Never call `new Date()` for day-boundary logic outside that module; services accept a `now` parameter so tests are deterministic.

## Folder structure (target — Phase 1 has created auth, db, areas service, shell and placeholder pages)

```
src/
  app/
    (auth)/sign-in/                 public
    (app)/                          everything else, behind requireUser()
      today/  list/  board/  calendar/  inbox/  settings/
      layout.tsx                    sidebar (desktop) / bottom nav + FAB (mobile), command palette
    api/
      auth/[...all]/route.ts        Better Auth
      mcp/route.ts                  MCP server
      cron/tick/route.ts            scheduler entry
      google/{connect,callback}/    integrations OAuth
      push/{subscribe,action}/      web push
      telegram/webhook/
    manifest.ts  offline/           PWA (service worker is public/sw.js; icons public/icons via scripts/generate-icons.mjs)
  components/
    ui/                             shadcn primitives (don't hand-edit much)
    items/  views/  quick-add/  settings/  inbox/
  server/
    db/{schema.ts,index.ts}  drizzle/   migrations
    services/                       items, areas, tags, reminders, calendar, gmail, candidates, settings, devices
    actions/                        server actions = thin wrappers over services
    auth.ts                         Better Auth config, requireUser()
    mcp/tools.ts                    tool definitions → services
    integrations/{google,telegram,push,email,anthropic}.ts
  lib/
    time.ts  horizon.ts  quick-add/parse.ts  reminders/schedule.ts  crypto.ts  env.ts  validation/
  proxy.ts
tests/        unit (Vitest) mirrors src/lib and src/server/services
e2e/          Playwright smoke tests
docs/
```

## Conventions

- The app name comes from `APP_NAME` in `src/lib/config.ts` — never hard-code "Orbit" in UI text.
- Area colours are token names (`blue`, `violet`, … → `--area-*` in `globals.css`); area icons are lucide names. Both lists live in `src/lib/areas.ts` (validation) and icons map to components in `src/components/area-icon.tsx`. Add new choices in both places.
- Forms use native `<select>`/date/time inputs (good on Android, no empty-value problems with Radix Select).
- Unused parameters/vars are prefixed `_` (ESLint is configured to allow that), e.g. services that don't need `ctx` yet.
- shadcn style is `radix-nova`; generated components import `cn` from the `cn` package. Theme switching uses `next-themes` (class on `<html>`, stored per device).
- TypeScript strict, no `any`. Zod schemas in `src/lib/validation/` are the single source for input types (`z.infer`).
- Server Components by default; `"use client"` only where there is interactivity. Mutations via server actions; route handlers only for external callers (cron, webhooks, OAuth callbacks, MCP, service worker).
- Services: plain async functions `fn(input, ctx)` where `ctx = { now: Date, source: 'manual' | 'claude' | 'gmail' }`. They throw typed errors (`NotFoundError`, `ValidationError`); adapters translate.
- Calendar sync failures must not fail the item write: write the item, mark `gcal_sync_status = 'error'`, retry in the tick.
- DB: snake_case columns, `uuid` PKs (`gen_random_uuid()`), `created_at`/`updated_at` on every table. Schema changes only through drizzle-kit generated migrations, committed.
- Env access only through `env()` in `src/lib/env.ts` (Zod-validated, `server-only`). The single exception is `drizzle.config.ts`, which runs outside Next.
- Styling: design tokens as CSS variables (dark first, light second), area colours as tokens. Respect `prefers-reduced-motion`. Tabular numerals for times/countdowns.
- Tests are required for pure logic: reminder schedule, horizon, quick-add parser, extractor heuristics, duplicate detection.
- Commits: one per phase minimum, imperative subject prefixed with the phase (`phase 2: item CRUD + list view`).

## Commands

```
npm run dev          # http://localhost:3000
npm run build        # works without .env.local
npm run lint
npm run typecheck    # next typegen && tsc --noEmit (typegen creates the global PageProps/LayoutProps types)
npm test             # vitest run
npm run e2e          # playwright (starts its own throwaway DB + dev server on :3100)
npm run e2e:install  # once: download Playwright's Chromium
npm run db:generate  # drizzle-kit generate
npm run db:migrate   # drizzle-kit migrate
npm run db:seed      # seed default areas + settings row (idempotent)
```

Regenerating the Better Auth tables (only when auth plugins change): the CLI can't load `src/server/auth.ts` (it imports `server-only`), so write a throwaway config in the repo root that repeats the plugin list with dummy secrets and `drizzleAdapter({} as never, { provider: "pg" })`, then run `npx auth@<installed version> generate --config <file> --output src/server/db/auth-schema.ts -y`, delete the throwaway file, re-add `.enableRLS()` to every table (a unit test fails if one is missing) and run `npm run db:generate`.

Playwright: before clicking on a freshly loaded page (especially Settings), `await page.waitForLoadState("networkidle")` — `next dev` compiles on first visit and a click before hydration does nothing; also wait for networkidle before a reload that must see a background save.

Vitest runs at most 4 files at once (`maxWorkers: 4`): each service test starts its own PGlite (WASM), and many starting together occasionally abort.

Service tests use PGlite: `tests/helpers/db.ts` runs the real migrations into an in-memory Postgres and installs it as `db()` (via `globalThis.__orbitDb`).

Checking the UI without Supabase/Google: `npx tsx e2e/server.ts` starts exactly that — in-memory PGlite (migrated, seeded, with a test user + session) on :5544 and `next dev` on :3100 with dummy env (see `e2e/env.ts`; the session cookie is `better-auth.session_token=<sessionCookieValue()>`). Stop any other `next dev` in this folder first (they share `.next`; a stopped background task can leave one running — Next prints its PID). The e2e env includes dummy Google integration keys, so Settings shows "Connect"; never let a test follow the redirect to Google — read the `Location` header with `page.request.get(..., { maxRedirects: 0 })`. Scripts that write to the test DB from outside must use `sql.unsafe(...)` (simple protocol) or they hit the same PGlite error. PGlite's socket server multiplexes connections at the message level, so overlapping queries from two connections fail with "unnamed prepared statement does not exist"; use `DATABASE_POOL_MAX=1` and expect the *first* request after start-up to fail occasionally (the e2e global setup warms up and retries). Real Postgres doesn't do this. `TaskStop` can leave `next dev` and the PGlite server running (Windows doesn't kill the children); free ports 3100/5544 (`netstat -ano` + `taskkill //PID <pid> //F //T`) before restarting. The e2e server generates fresh VAPID keys at start-up and sets `CRON_SECRET` from `e2e/env.ts`.

Standalone scripts that import server code (like the seed) run with `tsx --conditions=react-server` so `server-only` resolves to its no-op build. Vitest aliases `server-only` to `tests/server-only.ts` for the same reason.

## Environment variables (final list; `.env.example` created in Phase 1)

| Var | Phase | Purpose |
|---|---|---|
| `DATABASE_URL` | 1 | Supabase pooled Postgres URL |
| `DATABASE_POOL_MAX` | 2b | Optional, default 5. Connections per server instance (1 for the local PGlite test DB) |
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` | 1 | Session signing, base URL |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | 1 | Sign-in (and integrations from Phase 4) |
| `ALLOWED_EMAILS` | 1 | Comma-separated allowlist |
| `GOOGLE_INTEGRATION_CLIENT_ID`, `GOOGLE_INTEGRATION_CLIENT_SECRET` | 4 | Optional. Personal-mode client for Calendar/Gmail (docs/GOOGLE_SETUP.md) |
| `GOOGLE_GMAIL_CLIENT_ID`, `GOOGLE_GMAIL_CLIENT_SECRET` | 8b | Optional. A Personal-mode client owned by a *different* account whose Gmail Orbit reads (the college one); Personal-mode clients reject other accounts (`client_user_mismatch`). Unset ⇒ Gmail uses the integration client. `oauthClient(purpose)` / `config(purpose)` in `services/google.ts` pick it |
| `ENCRYPTION_KEY` | 4 | Optional until Google is connected. 32-byte base64 key for refresh tokens; never change it afterwards |
| `CRON_SECRET` | 5 | Optional until scheduling. Shared secret for `/api/cron/tick` (`Authorization: Bearer …`; Vercel cron sends it automatically) |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | 5 | Optional. Web push (`npx web-push generate-vapid-keys`); the public key reaches the browser as a prop from Settings, not via `process.env` in client code |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` | 5b | Optional Telegram channel; the webhook secret only matters once deployed on https |
| `ANTHROPIC_API_KEY`, `GMAIL_LLM_EXTRACTOR`, `GMAIL_LLM_DAILY_CAP` | 7b | Optional AI extractor (key; `1` to offer it; emails/day, default 50) |

## Version notes / gotchas (verified 2026-11-11)

- Next.js `16.4.x`: `middleware.ts` → `proxy.ts` (root or `src/`), Node runtime. Stay ≥ 16.2.6. Its docs ship in `node_modules/next/dist/docs/` — read the relevant guide before using an unfamiliar API (see `AGENTS.md`, which `next dev` maintains).
- Tailwind 4 runs through `@tailwindcss/postcss` (`postcss.config.mjs`), as in the Next docs. (Phase 1 used the `@tailwindcss/turbopack` loader; in dev it never regenerated CSS for new classes — only `next build` did — so it was replaced in Phase 3.) Tokens live in `src/app/globals.css` (`@theme inline` + `:root` / `.dark`).
- `motion` 14 (`motion/react`). React reveals streamed Suspense content on an animation frame, so a **hidden** browser tab/pane stays on the loading skeleton; that's the environment, not a bug. Don't put `initial={{ opacity: 0 }}` on whole pages (content would be invisible before JS) — the page transition is CSS (`(app)/template.tsx`).
- npm 11 blocks dependency install scripts by default (warnings about `esbuild` postinstall are harmless here). `@types/node` must be ≥ 22 for Vitest 5.
- Zod 4: use top-level `z.url()` / `z.email()`.
- Bash heredocs with many files have failed on this machine with quoting errors — write files with the Write tool instead.
- `next-themes` 0.4 + React 19: pass `scriptProps={{ type: typeof window === "undefined" ? "text/javascript" : "text/plain" }}` or React logs a script-tag error.
- `chrono-node` 2.10: use `chrono.en.GB` (day-first) with `{ instant, timezone: 330 }` and `forwardDate: true`.
- `better-auth` `1.7.26` (Phase 6). MCP/OAuth is in separate packages at the same version: `@better-auth/oauth-provider`, `@better-auth/mcp` (`mcp()` *is* the provider — never also register `oauthProvider()`), `@better-auth/cimd` (`/node` export has the safe metadata fetcher). Regenerate auth tables with the CLI procedure under Commands after plugin changes. Passkey may live in `@better-auth/passkey`.
- MCP: `@modelcontextprotocol/sdk` 1.x is the old monolith. `@modelcontextprotocol/server` 2.4: `createMcpHandler(factory, { legacy: "stateless" })` returns `{ fetch }`; the factory builds a fresh `McpServer` per request; `registerTool(name, { inputSchema: z.object(...) }, cb)`. Requires Zod ≥ 4.2. 2025-era clients need `accept: application/json, text/event-stream`; responses may be SSE.
- Claude connector auth reference: https://claude.com/docs/connectors/building/authentication
- Vercel Hobby cron: daily at most, hour precision, up to 100 jobs.
- Local machine: Windows 11, Node 26, npm 11, PowerShell 5.1 (no `&&`). Git for Windows is at `C:\Program Files\Git\cmd\git.exe` (use the full path if `git` isn't on PATH in the session).
- The project lives at `C:\dev\orbit`. It was moved out of OneDrive on purpose (`node_modules`/`.next` in a synced folder cause file locks and endless syncing) — never work in a OneDrive path.
