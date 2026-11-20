"use client";

import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DEFAULT_CONSTANTS, scheduleBeforeDue, type ReminderConstants } from "@/lib/reminders/schedule";
import { addLocalDays, daysBetween } from "@/lib/time";
import { saveReminderSettingsAction } from "@/server/actions/reminders";
import { Switch } from "./switch";

export type ReminderSettingsProps = {
  reminderTime: string;
  combined: boolean;
  channelPush: boolean;
  channelEmail: boolean;
  /** Email reminders go through the connected Gmail. */
  gmailConnected: boolean;
  constants: ReminderConstants;
};

const fieldClass =
  "h-9 rounded-md border bg-background px-2 text-sm tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/** "15, 10, then daily from 5 days before" for a deadline `days` away. */
function preview(days: number, constants: ReminderConstants): string {
  const anchor = "2026-01-01";
  const due = addLocalDays(anchor, days);
  const left = scheduleBeforeDue({ type: "task", status: "todo", anchorOn: anchor, dueOn: due, constants })
    .map((d) => daysBetween(d, due))
    .sort((a, b) => b - a);
  // Split into sparse checkpoints and the final daily run.
  let firstDaily = left.length - 1;
  while (firstDaily > 0 && left[firstDaily - 1] === left[firstDaily]! + 1) firstDaily--;
  const sparse = left.slice(0, firstDaily);
  const dailyFrom = left[firstDaily] ?? 0;
  const tail = dailyFrom === 0 ? "on the day" : `daily from ${dailyFrom} day${dailyFrom === 1 ? "" : "s"} before`;
  if (sparse.length > 6) return `every ${sparse[0]! - sparse[1]!} days from ${sparse[0]} days before, then ${tail}`;
  return sparse.length ? `${sparse.join(", ")} days before, then ${tail}` : tail.charAt(0).toUpperCase() + tail.slice(1);
}

export function ReminderSettings(props: ReminderSettingsProps) {
  const [time, setTime] = useState(props.reminderTime.slice(0, 5));
  const [combined, setCombined] = useState(props.combined);
  const [channelPush, setChannelPush] = useState(props.channelPush);
  const [channelEmail, setChannelEmail] = useState(props.channelEmail);
  const [c, setC] = useState<ReminderConstants>({ ...DEFAULT_CONSTANTS, ...props.constants });
  const [pending, startTransition] = useTransition();
  const examples = useMemo(() => [3, 8, 20, 45, 90].map((d) => ({ d, text: preview(d, c) })), [c]);

  const save = () =>
    startTransition(async () => {
      const res = await saveReminderSettingsAction({ reminderTime: time, remindersCombined: combined, channelPush, channelEmail, constants: c });
      if (res.ok) toast.success("Reminder settings saved");
      else toast.error(res.error);
    });

  const num = (key: keyof Omit<ReminderConstants, "overdueDaily">, label: string, min: number, max: number) => (
    <label className="flex items-center justify-between gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <input
        type="number"
        min={min}
        max={max}
        value={c[key]}
        onChange={(e) => setC({ ...c, [key]: Math.max(min, Math.min(max, Number(e.target.value) || min)) })}
        className={`${fieldClass} w-20`}
      />
    </label>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label htmlFor="reminder-time" className="text-sm">
          <span className="font-medium">Time of the daily reminder</span>
          <span className="block text-muted-foreground">India time. At most one reminder a day.</span>
        </label>
        <input id="reminder-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} className={fieldClass} />
      </div>

      <div className="flex items-start justify-between gap-4 border-t pt-4">
        <div className="text-sm">
          <p className="font-medium">One combined notification</p>
          <p className="text-muted-foreground">
            “3 reminders: DBMS assignment — 5 days · …”. Off = one per item, each with Mark done and Snooze buttons.
          </p>
        </div>
        <Switch checked={combined} onChange={setCombined} label="One combined notification" />
      </div>

      <div className="flex items-start justify-between gap-4 border-t pt-4">
        <div className="text-sm">
          <p className="font-medium">Notifications on my devices</p>
          <p className="text-muted-foreground">Phone and laptop (web push). Telegram has its own switch below.</p>
        </div>
        <Switch checked={channelPush} onChange={setChannelPush} label="Notifications on my devices" />
      </div>

      <div className="flex items-start justify-between gap-4 border-t pt-4">
        <div className="text-sm">
          <p className="font-medium">Also by email</p>
          <p className="text-muted-foreground">
            {props.gmailConnected
              ? "The same daily reminder, sent from your connected Gmail to itself."
              : "Connect Gmail (below) to get the daily reminder by email too."}
          </p>
        </div>
        <Switch checked={channelEmail} onChange={setChannelEmail} label="Daily reminder by email" disabled={!props.gmailConnected && !channelEmail} />
      </div>

      <details className="group border-t pt-4">
        <summary className="cursor-pointer text-sm font-medium">How often (the schedule rule)</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {num("divisor", "Gap = time left ÷", 2, 10)}
          {num("maxStep", "Largest gap (days)", 1, 30)}
          {num("minStep", "Smallest gap (days)", 1, 7)}
          {num("shortTaskDays", "Daily if due within (days)", 0, 14)}
          <label className="flex items-center justify-between gap-3 text-sm sm:col-span-2">
            <span className="text-muted-foreground">Keep reminding daily while overdue</span>
            <Switch checked={c.overdueDaily} onChange={(v) => setC({ ...c, overdueDaily: v })} label="Daily while overdue" />
          </label>
        </div>
        <ul className="mt-4 space-y-1 rounded-xl bg-muted/50 p-3 text-sm">
          {examples.map(({ d, text }) => (
            <li key={d} className="flex gap-3">
              <span className="w-20 shrink-0 tabular-nums text-muted-foreground">Due in {d}d</span>
              <span>{text}</span>
            </li>
          ))}
        </ul>
        <Button variant="ghost" size="sm" className="mt-2" onClick={() => setC(DEFAULT_CONSTANTS)}>
          Back to the defaults
        </Button>
      </details>

      <div className="flex justify-end border-t pt-4">
        <Button onClick={save} disabled={pending}>
          Save
        </Button>
      </div>
    </div>
  );
}
