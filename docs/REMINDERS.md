# Reminder schedule rule

One pure function, `computeReminderDates(input): LocalDate[]` in `src/lib/reminders/schedule.ts`. All dates are calendar days in `Asia/Kolkata`. At most one reminder per item per day; the daily run sends at the configured time (default 09:00 IST).

## Inputs

- `createdOn` — local date the item was created (or the date the deadline was last changed; see below)
- `dueOn` — local date of the deadline (for events: the start date)
- `today`
- `status` — no reminders for `done` / `dropped`
- `snoozedUntil?` — skip days before this date
- `override?` — `{ mode: 'custom', daysBefore: number[] }` or `{ mode: 'dailyFrom', daysBefore: number }` or `{ mode: 'off' }`
- `constants` — tweakable in Settings:

| Constant | Default | Meaning |
|---|---|---|
| `DIVISOR` | 4 | `step = round(duration / DIVISOR)` |
| `MIN_STEP` | 1 | lower clamp (days) |
| `MAX_STEP` | 7 | upper clamp (days) |
| `SHORT_TASK_DAYS` | 3 | at or below this duration: daily from creation |
| `OVERDUE_DAILY` | true | keep reminding daily after the deadline until done |

## Rule (auto mode)

```
duration = dueOn − createdOn            (whole days)
if duration ≤ SHORT_TASK_DAYS:  remind every day from createdOn+1 … dueOn
else:
  step = clamp(round(duration / DIVISOR), MIN_STEP, MAX_STEP)
  checkpoints: dueOn − k·step for k = 2, 3, 4 …   while the date is strictly after createdOn
  daily:       dueOn − step … dueOn
overdue:       every day after dueOn while status is todo / in progress
```

"Days left" below = `dueOn − reminderDate`. `round` is half-up (`Math.round`), so 10 days → step 3.

## Worked examples (approved by the user on 2026-11-20, as is)

| Duration | step | Checkpoints (days left) | Daily stretch (days left) | Reminders before due |
|---|---|---|---|---|
| 3 | — | — | 2, 1, 0 | 3 |
| 8 | 2 | 6, 4 | 2, 1, 0 | 5 |
| 20 | 5 | 15, 10 | 5, 4, 3, 2, 1, 0 | 8 |
| 45 | 7 (clamped from 11) | 42, 35, 28, 21, 14 | 7 … 0 | 13 |
| 60 | 7 (clamped from 15) | 56, 49, 42, 35, 28, 21, 14 | 7 … 0 | 15 |
| 90 | 7 (clamped from 23) | 84, 77, … , 14 (11 dates) | 7 … 0 | 19 |

The user was shown the weekly-for-months effect of the clamp for long deadlines and kept it. The constants are editable in Settings → Reminders → "How often", which previews these five cases live.

**Repeating items** (added in Phase 5, a deliberate exception): occurrences are created 8 weeks ahead, so the deadline rule would remind about the occurrence 4–5 weeks away every week. A new series therefore defaults to `custom` with `daysBefore: [1]` — the day before and the day itself (`SERIES_REMINDERS` in `src/server/services/series.ts`). Changeable per item.

## Implementation (Phase 5)

- Rule: `src/lib/reminders/schedule.ts` — `scheduleBeforeDue`, `remindsOn(input, day)`, `upcomingReminders`, `stepFor`. Wording/bundling: `src/lib/reminders/message.ts`.
- Run: `src/server/services/reminders.ts` (`runDailyReminders`), called by the tick. Push: `src/server/integrations/push.ts` + `services/notify.ts`; service worker `public/sw.js`.
- Per-item overrides are stored as `items.reminder_mode` + `reminder_config` (`{ daysBefore: number[] }` for custom, `{ from: number }` for daily_from).

## Behaviour notes

- Dates are **computed, not stored**. The daily run asks, for each open item, "is today in `computeReminderDates(...)`?". The item detail view calls the same function to list upcoming dates.
- When the deadline changes, `reminder_anchor_on` is reset to today so the spacing adapts to the new duration.
- Items without a date get no reminders. Events remind up to their start date and never go "overdue".
- Sent reminders are recorded in `reminder_log (item_id, local_date, channel)` with a unique constraint — this is what makes the run exactly-once and safe to re-trigger.
- Missed days are not replayed; the next run sends only that day's state.
- Combined mode (default): one notification per day — `3 deadlines: DBMS assignment — 5 days · Hackathon reg — tomorrow · …`, ordered overdue → soonest, tap opens Today. Per-task mode sends one each, with "Mark done" / "Snooze to tomorrow" / "Open" actions. In combined mode the actions are "Open" only (actions can't target several items).
