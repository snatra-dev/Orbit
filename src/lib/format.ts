import { format } from "date-fns";
import { anchorDate } from "./horizon";
import { daysBetween, inAppZone, localDateOf } from "./time";

export type DateLabelInput = {
  type: "task" | "event";
  dueAt: Date | null;
  startAt: Date | null;
  allDay: boolean;
  status: "todo" | "in_progress" | "done" | "dropped";
};

export type DateLabel = {
  text: string;
  tone: "overdue" | "soon" | "normal";
};

/**
 * Short, human date for a row: "Overdue · 2d", "Today 23:59", "Tomorrow", "Fri 17:00",
 * "in 12 days", "12 Dec". Times are 24-hour IST.
 */
export function dateLabel(item: DateLabelInput, now: Date): DateLabel | null {
  const when = anchorDate(item);
  if (!when) return null;

  const local = inAppZone(when);
  const days = daysBetween(localDateOf(now), localDateOf(when));
  const time = item.allDay ? "" : ` ${format(local, "HH:mm")}`;
  const open = item.status === "todo" || item.status === "in_progress";

  const overdue =
    open &&
    item.type === "task" &&
    (item.allDay ? days < 0 : when.getTime() < now.getTime());

  if (overdue) {
    const late = Math.max(0, -days);
    return { text: late === 0 ? `Overdue${time}` : `Overdue · ${late}d`, tone: "overdue" };
  }
  const soon = open ? "soon" : "normal";
  if (days === 0) return { text: `Today${time}`, tone: soon };
  if (days === 1) return { text: `Tomorrow${time}`, tone: soon };
  if (days > 1 && days < 7) return { text: `${format(local, "EEE")}${time}`, tone: "normal" };
  if (days >= 7 && days <= 30) return { text: `in ${days} days`, tone: "normal" };
  const sameYear = localDateOf(now).slice(0, 4) === localDateOf(when).slice(0, 4);
  return { text: format(local, sameYear ? "d MMM" : "d MMM yyyy"), tone: "normal" };
}
