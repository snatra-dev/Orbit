"use client";

import { areaColorValue } from "@/components/area-icon";
import { useItemSheet } from "@/components/items/item-sheet";
import { localParts } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { ItemView } from "@/server/services/items";

/** One item in a calendar cell: area colour, time, title. Opens the edit sheet. */
export function CalendarPill({ item, overdue, day }: { item: ItemView; overdue: boolean; day: string }) {
  const sheet = useItemSheet();
  const at = item.type === "event" ? item.startAt : item.dueAt;
  // Only show the time on the day it starts (multi-day events repeat without it).
  const time = at && !item.allDay && localParts(at).date === day ? localParts(at).time : null;
  const done = item.status === "done" || item.status === "dropped";
  const color = item.area ? areaColorValue(item.area.color) : "var(--muted-foreground)";

  return (
    <button
      type="button"
      onClick={() => sheet.open(item)}
      title={item.title}
      className={cn(
        "flex w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-xs transition-colors hover:bg-muted",
        item.type === "event" && "bg-[color-mix(in_oklch,var(--pill)_16%,transparent)] hover:bg-[color-mix(in_oklch,var(--pill)_26%,transparent)]",
        done && "opacity-55",
      )}
      style={{ "--pill": color } as React.CSSProperties}
    >
      {item.type === "task" ? (
        <span
          aria-hidden
          className={cn("size-2 shrink-0 rounded-full border-[1.5px]", done && "bg-current")}
          style={{ borderColor: color, color }}
        />
      ) : null}
      {time ? <span className="tabular shrink-0 text-muted-foreground">{time}</span> : null}
      <span
        className={cn(
          "min-w-0 truncate font-medium",
          done && "line-through",
          overdue && "text-destructive",
        )}
      >
        {item.title}
      </span>
    </button>
  );
}
