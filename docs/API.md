# API surface

Three kinds of entry point, all thin adapters over `src/server/services/*`:

1. **Server actions** — everything the UI does.
2. **Route handlers** — only for callers that aren't the UI.
3. **MCP tools** — Claude.

Every one of them starts with `requireUser()` (session + allowlist), except where a different credential is listed below.

## Pages

| Path | View |
|---|---|
| `/sign-in` | Public. Google button (+ passkey once registered) |
| `/today` | Dashboard: overdue, due today, next 7 days, countdowns, quick add. `/` redirects here |
| `/list` | Grouped by horizon or area; filters, search, sort (state in URL params) |
| `/board` | Kanban by horizon (drag = pin) or by status |
| `/calendar` | Month / week (`?view=month|week&date=YYYY-MM-DD`) |
| `/inbox` | Review inbox for Gmail candidates |
| `/settings` | Areas, reminders, channels, Google, Gmail filters, MCP, devices, appearance |
| `/offline` | PWA offline shell |

Item detail opens as a sheet over the current view, not a separate page. Any view accepts `?item=<id>` to open it (shareable; notifications will use it). `/board?by=status` switches the board to status columns.

## Route handlers

| Method + path | Auth | Purpose | Phase |
|---|---|---|---|
| `ALL /api/auth/[...all]` | Better Auth | Sign-in, sessions, passkeys, OAuth server endpoints for MCP | 1 |
| `GET /api/google/connect[?purpose=gmail]` | session | Start the Calendar (default) or Gmail OAuth flow (Personal-mode client, offline access, consent prompt, PKCE S256 + `state`/purpose in an httpOnly cookie). Gmail scope: `gmail.modify` (read + the UNREAD label only; see `assertAllowedGmailCall`). Gmail may use its own client (`GOOGLE_GMAIL_CLIENT_ID`) | 4, 7 |
| `GET /api/google/callback` | session + `state` | Checks state + granted scopes, stores the encrypted refresh token, finds/creates the "Orbit" calendar, back-fills items after responding; redirects to `/settings?google=connected\|denied\|missing_scopes\|expired\|api_disabled\|not_configured\|error` | 4 |
| `POST /api/cron/tick` | `Authorization: Bearer CRON_SECRET` | Scheduler entry: reminders, Gmail scan, calendar pull, recurrence, retries, purge | 5 |
| `GET /api/cron/tick` | same (Vercel cron sends GET) | Backup trigger | 5 |
| `POST /api/push/action` | session cookie (the service worker's same-origin fetch sends it) | `{ itemId, action: "done" \| "snooze" }` from a notification's buttons. On 401/404 the worker opens the app instead | 5 |

| `POST /api/telegram/webhook` | `X-Telegram-Bot-Api-Secret-Token` = `TELEGRAM_WEBHOOK_SECRET` (constant-time) | Telegram updates: `/start CODE` links the chat; button taps `done:<id>` / `snooze:<id>` from the linked chat only. Always 200 when authenticated | 5b |

Saving/removing push subscriptions is a server action (`savePushSubscriptionAction`, `removeDeviceAction`), not a route.
| `POST /api/telegram/webhook` | `X-Telegram-Bot-Api-Secret-Token` | Link code + bot commands | 5 |
| `GET/POST/DELETE /api/mcp` | OAuth access token (JWT, audience = this URL, user re-checked against the allowlist, app must still have consent) or `Bearer orbit_…` personal token | MCP Streamable HTTP via `@modelcontextprotocol/server` v2 `createMcpHandler` (2026-07-28 + stateless 2025 fallback). No/invalid token → 401 `WWW-Authenticate: Bearer resource_metadata=…` | 6 |
| `GET /.well-known/[...path]` | public | Passes to Better Auth: `oauth-protected-resource[/api/mcp]` (RFC 9728), `oauth-authorization-server/api/auth` (RFC 8414). OIDC discovery is at `/api/auth/.well-known/openid-configuration` | 6 |
| `/oauth/consent` (page) | session + allowlist | Consent screen; Allow/Deny post to `/api/auth/oauth2/consent` with the signed request | 6 |

Shared behaviour: Zod-validated input, JSON errors `{ error: { code, message } }`, no stack traces, rate limiting on the public-facing ones in Phase 8.

### Rate limits (Phase 8)

Per IP, per minute, in memory per server instance (best-effort on Vercel): `/api/mcp` 120, `/api/cron/tick` 20, `/api/telegram/webhook` 60, `/api/push/action` 30, `/api/google/connect` 10 → `429` with `Retry-After`. Better Auth (`/api/auth/*`): 60 plus its stricter built-in sign-in rules, production only. Server actions require a session and Next's origin check.

## Server actions (by service)

- **items** (`src/server/actions/items.ts`) — `quickAddAction(text)`, `saveItemAction(form)` (edit sheet → `series.saveItem`: update + optional start-repeating / apply-to-later), `setStatusAction`, `pinHorizonAction`, `deleteItemAction`, `restoreItemAction` (undo), `stopRepeatingAction`, `getItemAction(id)` and `searchItemsAction(q)` (read-only, for `?item=` and the palette), `addSubtaskAction`, `updateSubtaskAction` (tick/rename), `deleteSubtaskAction`, `moveSubtaskAction`. `snoozeItemAction(id, until?)` (Phase 3; default tomorrow, `null` clears). **areas** (`src/server/actions/areas.ts`) — `createAreaAction`, `updateAreaAction` (name/#tag/colour/icon), `moveAreaAction`, `archiveAreaAction`, `restoreAreaAction`
- **areas / tags** — `createArea`, `updateArea`, `reorderAreas`, `archiveArea`; tags are created implicitly
- **reminders** (`src/server/actions/reminders.ts`) — `saveReminderSettingsAction` (time, combined, push on/off, rule constants), `sendTestNotificationAction`, `savePushSubscriptionAction`, `removeDeviceAction`, `getItemRemindersAction(id)` (mode, config, next dates), `setItemRemindersAction({ id, mode, daysBefore? })`. The rule preview in Settings runs the pure schedule function in the browser. Telegram (5b): `startTelegramLinkAction` (code + t.me link), `checkTelegramLinkAction` (poll getUpdates, local dev), `unlinkTelegramAction`, `sendTestTelegramAction`, `setTelegramChannelAction(on)`, `registerTelegramWebhookAction` (https only)
- **claude** (`src/server/actions/claude.ts`) — `createApiTokenAction(name)` (returns the token once), `revokeApiTokenAction(id)`, `disconnectOAuthAppAction(consentId)` (revokes refresh tokens + deletes consent)
- **calendar** (`src/server/actions/google.ts`) — `disconnectCalendarAction`, `setCalendarPopupsAction(on)`, `syncCalendarNowAction` (pull, then push), `setCalendarImportAction(on)`, `setShowGoogleEventsAction(on)`, `listCalendarsAction`, `chooseCalendarAction({id,name})`, `useOrbitCalendarAction`. Push sync itself is not an action: every item write calls `syncItems(ids)` in `src/server/services/calendar-sync.ts`
- **inbox / gmail** (`src/server/actions/inbox.ts`) — `approveCandidateAction(id, edits?)` (edits = title, type, local date/time, area, priority), `mergeCandidateAction(id, itemId)`, `rejectCandidateAction(id)`, `restoreCandidateAction(id)` (undo), `getCandidateEmailAction(id)` (8b: the full email from Gmail, read-only, not stored), `openEmailAction(messageId)` / `setEmailUnreadAction(messageId, unread)` (8b All mail: fetch + mark read; no revalidation), `approveCandidatesAction(list)` ("Add all" for one email's suggestions: `[{id, edits?}]`, all checked before any is added), `emailDraftAction(messageId)` / `addFromEmailAction(messageId, fields[])` (All mail → Add to Orbit: one card per date — the email's pending suggestions plus a fresh read of the email — or one card with its subject; saves every card through the items service with the email link, a task may be undated, all checked first, and marks that email's pending suggestions approved), `scanGmailNowAction`, `addGmailFilterAction`, `removeGmailFilterAction`, `setGmailScanHoursAction(hours)`, `setLlmExtractorAction(on)` (7b), `disconnectGmailAction`. Google Calendar suggestions (2026-12-06): `addCalendarSuggestionAction(id, edits?)`, `dismissCalendarSuggestionAction(id)`, `restoreCalendarSuggestionAction(id)` (undo), `dismissAllCalendarSuggestionsAction(ids)`; `scanGmailNowAction` also refreshes them. (The digest and email reminders were removed 2026-12-03: Orbit never sends email.)
- **settings / devices** — `updateSettings`, `revokeSession`, `rotateMcpToken`, `startTelegramLink`

Reads happen in Server Components by calling service query functions directly (`listItems(filters)`, `getDashboard(now)`, …).

## MCP tools (Phase 6)

Defined in `src/server/mcp/tools.ts` (`createOrbitServer`), all over the same services as the UI with `ctx.source = "claude"`. Dates accept natural language or ISO, resolved in IST (`src/lib/mcp/when.ts`, reusing the quick-add parser). Results are JSON text; service `ValidationError`/`NotFoundError` become tool errors (`isError`) with a readable message.

| Tool | Input | Notes |
|---|---|---|
| `list_areas` | — | slugs + names (read-only) |
| `add_task` | `title`, `due?`, `area?` (slug), `priority?` 1–3, `notes?`, `tags?`, `checklist?`, `links?`, `repeat?` | creates item + calendar event + reminders |
| `add_event` | `title`, `start` (may be a range), `end?`, `area?`, `priority?`, `notes?`, `tags?`, `repeat?` | |
| `list_items` | `status?` open/done/all, `horizon?` today/week/month/long/none, `area?`, `from?`, `to?`, `query?`, `limit?` | read-only |
| `get_upcoming` | `days?` (default 7) | overdue + next N days (read-only) |
| `get_item` | `id` | full details + next reminder dates (read-only) |
| `update_item` | `id` + any of `title, due, start, end, area, priority, notes, status, tags, horizon_pin` | null clears due/area/notes/end |
| `complete_item` | `id` | |
| `delete_item` | `id` | soft delete; destructive hint |
| `set_reminders` | `id`, `mode` auto/custom/daily_from/off, `days_before?`, `from_days_before?` | returns next dates |
| `get_review_inbox` | — | pending suggestions with date, sender, subject, snippet, Gmail link, likely duplicate (read-only) |
| `approve_candidate` | `id`, optional `title`, `type`, `when`, `area`, `priority` | adds it (as-is or corrected); description tells Claude to ask the user first |
| `merge_candidate` | `id`, `item_id` | attaches the email to an existing item |
| `reject_candidate` | `id` | dismisses (restorable in the app) |

Server instructions (sent on initialize) explain IST, areas, task vs event, and that adds create calendar events and reminders.

## Scheduler tick (what `/api/cron/tick` does, in order)

Implemented in `src/server/services/tick.ts` (`runTick`):

1. **Recurrence** — `materialiseAllSeries`: top up occurrences to the 8-week window.
2. **Calendar pull** — `pullCalendarChanges` (only if import is switched on).
3. **Calendar push** — `syncDirty`: retry failed items, push anything changed.
4. **Reminders** — `runDailyReminders`: if India time ≥ `settings.reminder_time` and today's `reminder_runs` row isn't `done`: claim it, compute today's reminders, claim each (item, day, channel) in `reminder_log`, send, finish. A send that reached no device releases its claims and marks the run `failed`, so the next tick retries. A run stuck in `running` for 10 minutes can be taken over.
5. **Housekeeping** — `purgeDeleted`: hard-delete items soft-deleted > 30 days ago (unlinking finished occurrences of a purged series first), drop reminder logs/runs > 90 days. Dead push subscriptions are removed when the push service answers 404/410.
6. **Calendar suggestions** — once a day (when `dailyRunPending`: reminder time reached, today's run not done): `refreshCalendarSuggestions` reads every upcoming event in the user's own writable calendars (max 10, not Orbit's); single events become pending Inbox suggestions (repeating, cancelled, past and Orbit-tagged events skipped); pending ones follow Google's edits/deletions; Google edits to events already added are copied onto their items.
7. **Gmail scan** — `scanGmailIfDue`: when `gmail_scan_hours` have passed since the last scan (Phase 7).

Each step is independent (one failing doesn't block the next) and must finish well inside the Vercel function time limit; the Gmail scan is capped per tick.
