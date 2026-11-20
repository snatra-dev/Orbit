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
| `GET /api/google/connect` | session | Start the Calendar OAuth flow (Personal-mode client, offline access, consent prompt, PKCE S256 + `state` in an httpOnly cookie). Gmail gets `?purpose=gmail` in Phase 7 | 4 |
| `GET /api/google/callback` | session + `state` | Checks state + granted scopes, stores the encrypted refresh token, finds/creates the "Orbit" calendar, back-fills items after responding; redirects to `/settings?google=connected\|denied\|missing_scopes\|expired\|api_disabled\|not_configured\|error` | 4 |
| `POST /api/cron/tick` | `Authorization: Bearer CRON_SECRET` | Scheduler entry: reminders, Gmail scan, calendar pull, recurrence, retries, purge | 5 |
| `GET /api/cron/tick` | same (Vercel cron sends GET) | Backup trigger | 5 |
| `POST /api/push/action` | session cookie (the service worker's same-origin fetch sends it) | `{ itemId, action: "done" \| "snooze" }` from a notification's buttons. On 401/404 the worker opens the app instead | 5 |

| `POST /api/telegram/webhook` | `X-Telegram-Bot-Api-Secret-Token` = `TELEGRAM_WEBHOOK_SECRET` (constant-time) | Telegram updates: `/start CODE` links the chat; button taps `done:<id>` / `snooze:<id>` from the linked chat only. Always 200 when authenticated | 5b |

Saving/removing push subscriptions is a server action (`savePushSubscriptionAction`, `removeDeviceAction`), not a route.
| `POST /api/telegram/webhook` | `X-Telegram-Bot-Api-Secret-Token` | Link code + bot commands | 5 |
| `ALL /api/mcp` | OAuth access token or `api_tokens` bearer | MCP Streamable HTTP (stateless) | 6 |
| `GET /.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server` | public | MCP auth discovery | 6 |

Shared behaviour: Zod-validated input, JSON errors `{ error: { code, message } }`, no stack traces, rate limiting on the public-facing ones in Phase 8.

## Server actions (by service)

- **items** (`src/server/actions/items.ts`) — `quickAddAction(text)`, `saveItemAction(form)` (edit sheet → `series.saveItem`: update + optional start-repeating / apply-to-later), `setStatusAction`, `pinHorizonAction`, `deleteItemAction`, `restoreItemAction` (undo), `stopRepeatingAction`, `getItemAction(id)` and `searchItemsAction(q)` (read-only, for `?item=` and the palette), `addSubtaskAction`, `updateSubtaskAction` (tick/rename), `deleteSubtaskAction`, `moveSubtaskAction`. `snoozeItemAction(id, until?)` (Phase 3; default tomorrow, `null` clears). **areas** (`src/server/actions/areas.ts`) — `createAreaAction`, `updateAreaAction` (name/#tag/colour/icon), `moveAreaAction`, `archiveAreaAction`, `restoreAreaAction`
- **areas / tags** — `createArea`, `updateArea`, `reorderAreas`, `archiveArea`; tags are created implicitly
- **reminders** (`src/server/actions/reminders.ts`) — `saveReminderSettingsAction` (time, combined, push on/off, rule constants), `sendTestNotificationAction`, `savePushSubscriptionAction`, `removeDeviceAction`, `getItemRemindersAction(id)` (mode, config, next dates), `setItemRemindersAction({ id, mode, daysBefore? })`. The rule preview in Settings runs the pure schedule function in the browser. Telegram (5b): `startTelegramLinkAction` (code + t.me link), `checkTelegramLinkAction` (poll getUpdates, local dev), `unlinkTelegramAction`, `sendTestTelegramAction`, `setTelegramChannelAction(on)`, `registerTelegramWebhookAction` (https only)
- **calendar** (`src/server/actions/google.ts`) — `disconnectCalendarAction`, `setCalendarPopupsAction(on)`, `syncCalendarNowAction` (pull, then push), `setCalendarImportAction(on)`, `setShowGoogleEventsAction(on)`, `listCalendarsAction`, `chooseCalendarAction({id,name})`, `useOrbitCalendarAction`. Push sync itself is not an action: every item write calls `syncItems(ids)` in `src/server/services/calendar-sync.ts`
- **gmail / candidates** — `scanNow`, `approveCandidate(id, edits?)`, `mergeCandidate(id, itemId)`, `rejectCandidate`, filter CRUD
- **settings / devices** — `updateSettings`, `revokeSession`, `rotateMcpToken`, `startTelegramLink`

Reads happen in Server Components by calling service query functions directly (`listItems(filters)`, `getDashboard(now)`, …).

## MCP tools (Phase 6)

Server name `orbit`. Dates accept ISO 8601 **or** natural language ("next Friday 5pm", "tomorrow"), resolved in Asia/Kolkata by the same parser as quick add; ambiguous dates return an error asking for clarification rather than guessing. Every tool returns a compact JSON result plus a one-line human summary. Tool descriptions must include examples and the list of area slugs.

| Tool | Input | Does |
|---|---|---|
| `list_areas` | — | Areas with slug, name, description of what belongs there. Call first if unsure where something goes |
| `add_task` | `title`, `due?`, `area?` (slug), `priority?` (1–3), `notes?`, `tags?`, `subtasks?`, `links?`, `recurrence?` | Creates a task (+ calendar event + reminders). Horizon is derived from `due`; no parameter needed |
| `add_event` | `title`, `start`, `end?`, `all_day?`, `area?`, `notes?`, `tags?`, `links?`, `recurrence?` | Creates an event |
| `list_items` | `horizon?`, `area?`, `status?` (default open), `type?`, `from?`, `to?`, `query?`, `limit?` | Filtered list |
| `get_upcoming` | `days` (default 7) | Overdue + everything due in the next N days, sorted |
| `update_item` | `id`, any editable field, `horizon_pin?` | Partial update |
| `complete_item` | `id` | Marks done |
| `delete_item` | `id` | Soft delete (recoverable for 30 days — say so in the result) |
| `set_reminders` | `id`, `mode` (`auto` / `custom` / `daily_from` / `off`), `days_before?`, `from_days_before?` | Returns the resulting upcoming reminder dates |
| `get_review_inbox` | `limit?` | Pending Gmail candidates with snippet and source |
| `approve_candidate` | `id`, optional field edits | Creates the item |
| `reject_candidate` | `id` | |

Items created here get `source = 'claude'`. `list_items` / `get_upcoming` results include `id`s so follow-up calls can reference them; when a title is ambiguous Claude should list first, then act.

## Scheduler tick (what `/api/cron/tick` does, in order)

Implemented in `src/server/services/tick.ts` (`runTick`):

1. **Recurrence** — `materialiseAllSeries`: top up occurrences to the 8-week window.
2. **Calendar pull** — `pullCalendarChanges` (only if import is switched on).
3. **Calendar push** — `syncDirty`: retry failed items, push anything changed.
4. **Reminders** — `runDailyReminders`: if India time ≥ `settings.reminder_time` and today's `reminder_runs` row isn't `done`: claim it, compute today's reminders, claim each (item, day, channel) in `reminder_log`, send, finish. A send that reached no device releases its claims and marks the run `failed`, so the next tick retries. A run stuck in `running` for 10 minutes can be taken over.
5. **Housekeeping** — `purgeDeleted`: hard-delete items soft-deleted > 30 days ago (unlinking finished occurrences of a purged series first), drop reminder logs/runs > 90 days. Dead push subscriptions are removed when the push service answers 404/410.
6. **Gmail scan** (Phase 7).

Each step is independent (one failing doesn't block the next) and must finish well inside the Vercel function time limit; the Gmail scan is capped per tick.
