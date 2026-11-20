"use client";

import { BellOff } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { getItemRemindersAction, setItemRemindersAction } from "@/server/actions/reminders";
import { fieldClass } from "./item-form";

type Mode = "auto" | "custom" | "daily_from" | "off";
type Loaded = { mode: Mode; days: string; from: number; upcoming: string[]; snoozedUntil: string | null };

const LABELS: Record<Mode, string> = {
  auto: "Automatic (spaced by time left)",
  custom: "On days I pick",
  daily_from: "Daily from … days before",
  off: "No reminders",
};

function day(date: string) {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

/** The sheet's Reminders section: choose the schedule, see the next dates. Saves at once. */
export function ItemReminders({ itemId }: { itemId: string }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let live = true;
    getItemRemindersAction(itemId).then((res) => {
      if (!live || !res.ok) return;
      const config = res.data.config;
      setData({
        mode: res.data.mode,
        days: config && "daysBefore" in config ? config.daysBefore.join(", ") : "7, 3, 1",
        from: config && "from" in config ? config.from : 3,
        upcoming: res.data.upcoming,
        snoozedUntil: res.data.snoozedUntil,
      });
    });
    return () => {
      live = false;
    };
  }, [itemId]);

  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;

  const apply = (mode: Mode, next: Loaded = data) =>
    startTransition(async () => {
      const days = next.days
        .split(/[\s,]+/)
        .filter(Boolean)
        .map(Number);
      const input =
        mode === "custom"
          ? { id: itemId, mode, daysBefore: days }
          : mode === "daily_from"
            ? { id: itemId, mode, daysBefore: next.from }
            : { id: itemId, mode };
      const res = await setItemRemindersAction(input);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setData({ ...next, mode, upcoming: res.data.upcoming });
    });

  const enterApplies = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault(); // don't submit the whole item form
      apply(data.mode);
    }
  };

  return (
    <div className="space-y-2.5">
      <select
        aria-label="Reminder schedule"
        className={fieldClass}
        value={data.mode}
        disabled={pending}
        onChange={(e) => {
          const mode = e.target.value as Mode;
          setData({ ...data, mode });
          // Auto and Off apply at once; the others wait for their value.
          if (mode === "auto" || mode === "off") apply(mode, { ...data, mode });
        }}
      >
        {(Object.keys(LABELS) as Mode[]).map((m) => (
          <option key={m} value={m}>
            {LABELS[m]}
          </option>
        ))}
      </select>

      {data.mode === "custom" ? (
        <div className="flex items-center gap-2">
          <input
            aria-label="Days before the deadline"
            className={fieldClass}
            value={data.days}
            placeholder="7, 3, 1"
            onChange={(e) => setData({ ...data, days: e.target.value })}
            onKeyDown={enterApplies}
          />
          <span className="shrink-0 text-xs text-muted-foreground">days before</span>
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => apply("custom")}>
            Apply
          </Button>
        </div>
      ) : null}

      {data.mode === "daily_from" ? (
        <div className="flex items-center gap-2">
          <input
            aria-label="Start daily reminders this many days before"
            type="number"
            min={0}
            max={60}
            className={`${fieldClass} w-20`}
            value={data.from}
            onChange={(e) => setData({ ...data, from: Number(e.target.value) || 0 })}
            onKeyDown={enterApplies}
          />
          <span className="text-xs text-muted-foreground">days before, then every day</span>
          <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => apply("daily_from")}>
            Apply
          </Button>
        </div>
      ) : null}

      {data.upcoming.length ? (
        <p className="text-sm">
          <span className="text-muted-foreground">Next: </span>
          {data.upcoming.map((d, i) => (
            <span key={d} className="whitespace-nowrap tabular-nums">
              {i ? " · " : ""}
              {day(d)}
            </span>
          ))}
        </p>
      ) : (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <BellOff className="size-3.5" aria-hidden />
          {data.mode === "off" ? "No reminders for this item." : "No reminders coming up (no date, or already finished)."}
        </p>
      )}
      {data.snoozedUntil ? <p className="text-xs text-muted-foreground">Snoozed until {day(data.snoozedUntil)}.</p> : null}
    </div>
  );
}
