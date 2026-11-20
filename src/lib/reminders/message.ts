import { APP_NAME } from "@/lib/config";
import { daysBetween, localParts, type LocalDate } from "@/lib/time";

/** What one reminder says about an item, and how a day's reminders are bundled. */

export type DueItem = {
  id: string;
  title: string;
  type: "task" | "event";
  /** Deadline (tasks) or start (events). */
  at: Date;
  allDay: boolean;
  dueOn: LocalDate;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "overdue 2 days" · "due today 23:59" · "tomorrow" · "5 days" (events: "starts today 14:00", "in 3 days"). */
export function dueLabel(item: DueItem, today: LocalDate): string {
  const days = daysBetween(today, item.dueOn);
  const time = item.allDay ? "" : ` ${localParts(item.at).time}`;
  if (item.type === "event") {
    if (days === 0) return `starts today${time}`;
    if (days === 1) return `tomorrow${time}`;
    return `in ${plural(days, "day")}`;
  }
  if (days < 0) return `overdue ${plural(-days, "day")}`;
  if (days === 0) return `due today${time}`;
  if (days === 1) return `due tomorrow${time}`;
  return plural(days, "day");
}

export type ReminderMessage = {
  title: string;
  body: string;
  tag: string;
  url: string;
  itemId?: string;
};

/** Overdue first, then soonest. */
export function orderForReminder(items: DueItem[]): DueItem[] {
  return [...items].sort((a, b) => a.at.getTime() - b.at.getTime());
}

/**
 * Combined (default): one notification for the day, "3 deadlines: A — 5 days · B — tomorrow".
 * Per item: one each, with Mark done / Snooze actions. A single item always gets those actions.
 */
export function buildReminderMessages(items: DueItem[], opts: { combined: boolean; today: LocalDate }): ReminderMessage[] {
  const ordered = orderForReminder(items);
  if (ordered.length === 0) return [];
  const single = (item: DueItem): ReminderMessage => ({
    title: item.title,
    body: capitalise(dueLabel(item, opts.today)),
    tag: `reminder-${item.id}`,
    url: `/today?item=${item.id}`,
    itemId: item.id,
  });
  if (!opts.combined || ordered.length === 1) return ordered.map(single);

  const overdue = ordered.filter((i) => i.type === "task" && i.dueOn < opts.today).length;
  const lines = ordered.map((i) => `${i.title} — ${dueLabel(i, opts.today)}`);
  return [
    {
      title: `${APP_NAME}: ${plural(ordered.length, "reminder")}${overdue ? ` (${overdue} overdue)` : ""}`,
      body: lines.join(" · "),
      tag: `reminders-${opts.today}`,
      url: "/today",
    },
  ];
}

function capitalise(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The same message for Telegram (HTML mode): bold title, one bullet per item. */
export function toTelegramText(message: ReminderMessage, appUrl: string): string {
  const lines = message.body.split(" · ");
  const body = lines.length > 1 ? lines.map((l) => `• ${escapeHtml(l)}`).join("\n") : escapeHtml(message.body);
  // Telegram only turns http(s) links into links; localhost addresses are left out.
  const link = /^https:\/\//.test(appUrl) ? `\n\n<a href="${appUrl.replace(/\/$/, "")}${message.url}">Open ${escapeHtml(APP_NAME)}</a>` : "";
  return `<b>${escapeHtml(message.title)}</b>\n${body}${link}`;
}
