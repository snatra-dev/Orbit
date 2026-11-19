"use client";

import { format } from "date-fns";
import { areaColorValue } from "@/components/area-icon";
import { daysBetween, inAppZone, localDateOf } from "@/lib/time";
import type { ItemView } from "@/server/services/items";
import { useItemSheet } from "./item-sheet";

/** Big "N days left" cards for the next few deadlines. */
export function Countdowns({ items }: { items: ItemView[] }) {
  const sheet = useItemSheet();
  if (items.length === 0) return null;
  const today = localDateOf(new Date());

  return (
    <section aria-label="Upcoming deadlines" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {items.map((item) => {
        const due = item.dueAt!;
        const days = daysBetween(today, localDateOf(due));
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => sheet.open(item)}
            className="group relative overflow-hidden rounded-2xl border bg-card p-4 text-left shadow-soft transition-colors hover:border-primary/40"
          >
            <span
              aria-hidden
              className="absolute inset-x-0 top-0 h-0.5"
              style={{ backgroundColor: item.area ? areaColorValue(item.area.color) : "var(--primary)" }}
            />
            <span className="tabular block text-3xl font-semibold tracking-tight">
              {days}
              <span className="ml-1 text-sm font-medium text-muted-foreground">
                {days === 1 ? "day" : "days"}
              </span>
            </span>
            <span className="mt-2 block truncate text-sm font-medium">{item.title}</span>
            <span className="tabular mt-0.5 block text-xs text-muted-foreground">
              {format(inAppZone(due), item.allDay ? "EEE d MMM" : "EEE d MMM, HH:mm")}
            </span>
          </button>
        );
      })}
    </section>
  );
}
