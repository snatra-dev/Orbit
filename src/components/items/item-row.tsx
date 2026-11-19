"use client";

import { Check, Flag, Link2, ListChecks, MoreHorizontal, Pencil, Pin, Repeat, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { areaColorValue } from "@/components/area-icon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { dateLabel } from "@/lib/format";
import { HORIZON_LABELS, HORIZONS } from "@/lib/horizon";
import { cn } from "@/lib/utils";
import type { ItemView } from "@/server/services/items";
import { useItemSheet } from "./item-sheet";
import { useItemActions } from "./use-item-actions";

export const toneClass = {
  overdue: "text-destructive bg-destructive/10",
  soon: "text-primary bg-primary/10",
  normal: "text-muted-foreground bg-muted",
} as const;

/** Re-renders once a minute so "Today 17:00" turns into "Overdue" without a reload. */
export function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export function ItemRow({ item }: { item: ItemView }) {
  const now = useNow();
  const sheet = useItemSheet();
  const { complete, remove, pin } = useItemActions();
  // Optimistic tick: the row strikes through at once, the list refreshes after the save.
  const [ticked, setTicked] = useState(false);
  const done = ticked || item.status === "done";
  const label = dateLabel(item, now);

  return (
    <li
      className={cn(
        "group relative flex items-start gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-muted/50",
        done && "opacity-60",
      )}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={done ? `Mark “${item.title}” as not done` : `Complete “${item.title}”`}
        onClick={() => {
          setTicked(!done);
          complete(item, () => setTicked(false));
        }}
        className={cn(
          "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border-[1.5px] transition-all",
          item.priority === 1 ? "border-destructive/70" : "border-muted-foreground/40",
          "hover:border-primary hover:bg-primary/10",
          done && "border-primary bg-primary text-primary-foreground hover:bg-primary",
        )}
      >
        <Check className={cn("size-3 transition-transform", done ? "scale-100" : "scale-0")} strokeWidth={3} aria-hidden />
      </button>

      <button
        type="button"
        onClick={() => sheet.open(item)}
        className="min-w-0 flex-1 text-left outline-none focus-visible:rounded-md"
      >
        <span
          className={cn(
            "block text-sm leading-5 font-medium break-words transition-colors",
            done && "text-muted-foreground line-through",
          )}
        >
          {item.title}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
          {item.type === "event" ? (
            <span className="rounded-md bg-accent px-1.5 py-px text-[11px] font-medium text-accent-foreground">
              Event
            </span>
          ) : null}
          {item.area ? (
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className="size-2 rounded-full"
                style={{ backgroundColor: areaColorValue(item.area.color) }}
              />
              {item.area.name}
            </span>
          ) : null}
          {item.priority === 1 ? (
            <span className="inline-flex items-center gap-1 text-destructive">
              <Flag className="size-3" aria-hidden />
              High
            </span>
          ) : null}
          {item.subtasks.total > 0 ? (
            <span className="tabular inline-flex items-center gap-1">
              <ListChecks className="size-3" aria-hidden />
              {item.subtasks.done}/{item.subtasks.total}
            </span>
          ) : null}
          {item.repeat ? (
            <span className="inline-flex items-center gap-1" title="Repeats">
              <Repeat className="size-3" aria-label="Repeats" />
            </span>
          ) : null}
          {item.links.length ? (
            <span className="inline-flex items-center gap-1" title="Links">
              <Link2 className="size-3" aria-hidden />
              {item.links.length}
            </span>
          ) : null}
          {item.horizonPin ? (
            <span className="inline-flex items-center gap-1" title="Pinned horizon">
              <Pin className="size-3" aria-hidden />
              {HORIZON_LABELS[item.horizonPin]}
            </span>
          ) : null}
          {item.tags.map((tag) => (
            <span key={tag}>#{tag}</span>
          ))}
        </span>
      </button>

      {label ? (
        <span
          className={cn(
            "tabular mt-0.5 shrink-0 rounded-md px-1.5 py-0.5 text-xs font-medium",
            toneClass[label.tone],
          )}
        >
          {label.text}
        </span>
      ) : null}

      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`More actions for “${item.title}”`}
          className="mt-0 flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-100 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 data-[state=open]:opacity-100 md:opacity-0 md:group-hover:opacity-100"
        >
          <MoreHorizontal className="size-4" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem onSelect={() => sheet.open(item)}>
            <Pencil aria-hidden />
            Edit
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs text-muted-foreground">Move to</DropdownMenuLabel>
          {HORIZONS.map((h) => (
            <DropdownMenuItem key={h} onSelect={() => pin(item, h)}>
              <Pin aria-hidden className={cn(item.horizonPin !== h && "opacity-0")} />
              {HORIZON_LABELS[h]}
            </DropdownMenuItem>
          ))}
          {item.horizonPin ? (
            <DropdownMenuItem onSelect={() => pin(item, null)}>
              <Pin aria-hidden className="opacity-0" />
              Automatic (from date)
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => remove(item)}>
            <Trash2 aria-hidden />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

export function ItemGroup({
  title,
  items,
  tone,
  empty,
}: {
  title: string;
  items: ItemView[];
  tone?: "overdue";
  empty?: string;
}) {
  if (items.length === 0 && !empty) return null;
  return (
    <section className="space-y-1">
      <h2
        className={cn(
          "flex items-center gap-2 px-2 text-xs font-medium tracking-wide text-muted-foreground uppercase",
          tone === "overdue" && "text-destructive",
        )}
      >
        {title}
        <span className="tabular rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground">
          {items.length}
        </span>
      </h2>
      {items.length ? (
        <ul>
          {items.map((item) => (
            // Status in the key: a row remounts (dropping its optimistic tick) when the
            // saved status changes, e.g. after Undo.
            <ItemRow key={`${item.id}:${item.status}`} item={item} />
          ))}
        </ul>
      ) : (
        <p className="px-2 py-3 text-sm text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}
