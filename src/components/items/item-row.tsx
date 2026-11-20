"use client";

import {
  AlarmClockOff,
  Check,
  Flag,
  Link2,
  ListChecks,
  MoreHorizontal,
  Pencil,
  Pin,
  Repeat,
  Trash2,
} from "lucide-react";
import { AnimatePresence, motion, useMotionValue, useTransform, type PanInfo } from "motion/react";
import { useEffect, useState, useSyncExternalStore } from "react";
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
import { localDateOf } from "@/lib/time";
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

/** Touch screens get swipe gestures; mouse users get the menu (and no accidental drags). */
const coarseQuery = "(pointer: coarse)";
function useCoarsePointer(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(coarseQuery);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(coarseQuery).matches,
    () => false,
  );
}

/** How far (px) a row must be swiped to act. */
const SWIPE_THRESHOLD = 88;

const shortDay = (date: string) => {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { timeZone: "UTC", weekday: "short" });
};

export function ItemRow({ item }: { item: ItemView }) {
  const now = useNow();
  const sheet = useItemSheet();
  const { complete, remove, pin, snooze } = useItemActions();
  const coarse = useCoarsePointer();
  // Optimistic tick: the row strikes through at once, the list refreshes after the save.
  // It's remembered for the item version it was made on only, so any newer data from the
  // server (the saved tick, or an Undo) replaces it — a stale tick can't stick.
  const version = new Date(item.updatedAt).getTime();
  const [tickedOn, setTickedOn] = useState<number | null>(null);
  const ticked = tickedOn === version;
  const setTicked = (on: boolean) => setTickedOn(on ? version : null);
  const done = ticked || item.status === "done";
  const open = item.status === "todo" || item.status === "in_progress";
  const label = dateLabel(item, now);
  const snoozed = item.snoozedUntil && item.snoozedUntil > localDateOf(now) ? item.snoozedUntil : null;

  const x = useMotionValue(0);
  const completeHint = useTransform(x, [0, SWIPE_THRESHOLD], [0, 1]);
  const snoozeHint = useTransform(x, [-SWIPE_THRESHOLD, 0], [1, 0]);

  const toggle = () => {
    setTicked(!done);
    complete(item, () => setTicked(false));
  };

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.x > SWIPE_THRESHOLD) toggle();
    else if (info.offset.x < -SWIPE_THRESHOLD && open) snooze(item);
  };

  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, height: 0, transition: { duration: 0.18 } }}
      transition={{ type: "spring", stiffness: 500, damping: 40 }}
      className="relative overflow-hidden rounded-xl"
    >
      {coarse ? (
        // Revealed behind the row while swiping.
        <div aria-hidden className="absolute inset-0 flex items-center justify-between px-4">
          <motion.span
            style={{ opacity: completeHint }}
            className="flex items-center gap-1.5 text-sm font-medium text-primary"
          >
            <Check className="size-4" />
            {done ? "Reopen" : "Done"}
          </motion.span>
          {open ? (
            <motion.span
              style={{ opacity: snoozeHint }}
              className="flex items-center gap-1.5 text-sm font-medium text-area-amber"
            >
              Snooze
              <AlarmClockOff className="size-4" />
            </motion.span>
          ) : null}
        </div>
      ) : null}

      <motion.div
        drag={coarse ? "x" : false}
        dragDirectionLock
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={{ left: open ? 0.6 : 0.1, right: 0.6 }}
        dragSnapToOrigin
        onDragEnd={onDragEnd}
        style={{ x }}
        className={cn(
          "group relative flex items-start gap-3 bg-background px-2 py-2.5 transition-colors hover:bg-muted/50",
          done && "opacity-60",
        )}
      >
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          aria-label={done ? `Mark “${item.title}” as not done` : `Complete “${item.title}”`}
          onClick={toggle}
          className={cn(
            "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors",
            item.priority === 1 ? "border-destructive/70" : "border-muted-foreground/40",
            "hover:border-primary hover:bg-primary/10",
            done && "border-primary bg-primary text-primary-foreground hover:bg-primary",
          )}
        >
          <AnimatePresence initial={false}>
            {done ? (
              <motion.span
                key="tick"
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                exit={{ scale: 0 }}
                transition={{ type: "spring", stiffness: 700, damping: 30 }}
              >
                <Check className="size-3" strokeWidth={3} aria-hidden />
              </motion.span>
            ) : null}
          </AnimatePresence>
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
            {snoozed && open ? (
              <span className="inline-flex items-center gap-1 text-area-amber" title="Reminders snoozed">
                <AlarmClockOff className="size-3" aria-hidden />
                Snoozed till {shortDay(snoozed)}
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
            {open ? (
              <DropdownMenuItem onSelect={() => snooze(item)}>
                <AlarmClockOff aria-hidden />
                Snooze until tomorrow
              </DropdownMenuItem>
            ) : null}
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
      </motion.div>
    </motion.li>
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
          <AnimatePresence initial={false}>
            {items.map((item) => (
              // Status in the key: a row remounts (dropping its optimistic tick) when the
              // saved status changes, e.g. after Undo.
              <ItemRow key={`${item.id}:${item.status}`} item={item} />
            ))}
          </AnimatePresence>
        </ul>
      ) : (
        <p className="px-2 py-3 text-sm text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}
