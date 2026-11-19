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
| `POST /api/push/subscribe`, `DELETE /api/push/subscribe` | session | Save / remove a push subscription | 5 |
| `POST /api/push/action` | signed, single-use action token in the notification payload | "Mark done" / "Snooze" from a notification without opening the app | 5 |
| `POST /api/telegram/webhook` | `X-Telegram-Bot-Api-Secret-Token` | Link code + bot commands | 5 |
| `ALL /api/mcp` | OAuth access token or `api_tokens` bearer | MCP Streamable HTTP (stateless) | 6 |
| `GET /.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server` | public | MCP auth discovery | 6 |

Shared behaviour: Zod-validated input, JSON errors `{ error: { code, message } }`, no stack traces, rate limiting on the public-facing ones in Phase 8.

## Server actions (by service)

- **items** (`src/server/actions/items.ts`) — `quickAddAction(text)`, `saveItemAction(form)` (edit sheet → `series.saveItem`: update + optional start-repeating / apply-to-later), `setStatusAction`, `pinHorizonAction`, `deleteItemAction`, `restoreItemAction` (undo), `stopRepeatingAction`, `getItemAction(id)` and `searchItemsAction(q)` (read-only, for `?item=` and the palette), `addSubtaskAction`, `updateSubtaskAction` (tick/rename), `deleteSubtaskAction`, `moveSubtaskAction`. `snoozeItemAction(id, until?)` (Phase 3; default tomorrow, `null` clears). **areas** (`src/server/actions/areas.ts`) — `createAreaAction`, `updateAreaAction` (name/#tag/colour/icon), `moveAreaAction`, `archiveAreaAction`, `restoreAreaAction`
- **areas / tags** — `createArea`, `updateArea`, `reorderAreas`, `archiveArea`; tags are created implicitly
- **reminders** — `setItemReminders`, `previewSchedule`, `updateReminderSettings`, `sendTestNotification(channel)`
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

1. **Reminders** — if local time ≥ `settings.reminder_time` and no `reminder_runs` row for today: claim the row, compute today's due reminders, send per enabled channel, log.
2. **Gmail scan** — if `gmail_scan_hours` elapsed since the last scan: fetch since cursor, extract, insert candidates, send a digest if any are new.
3. **Calendar** — retry items with `gcal_sync_status in ('pending','error')`; if import is enabled, pull with the sync token.
4. **Recurrence** — extend materialised occurrences to the 8-week window.
5. **Housekeeping (once a day)** — purge soft-deleted items > 30 days, expired link codes, dead push subscriptions.

Each step is independent (one failing doesn't block the next) and must finish well inside the Vercel function time limit; the Gmail scan is capped per tick.
