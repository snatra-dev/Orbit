"use client";

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { Flag, ListChecks, Pin, Repeat } from "lucide-react";
import { useId, useOptimistic, useState, useTransition } from "react";
import { toast } from "sonner";
import { areaColorValue } from "@/components/area-icon";
import { toneClass, useNow } from "@/components/items/item-row";
import { useItemSheet } from "@/components/items/item-sheet";
import { dateLabel } from "@/lib/format";
import { HORIZON_LABELS, HORIZONS, type Horizon } from "@/lib/horizon";
import { cn } from "@/lib/utils";
import { STATUS_LABELS } from "@/lib/validation/items";
import { pinHorizonAction, setStatusAction } from "@/server/actions/items";
import type { ItemView } from "@/server/services/items";

export type BoardMode = "horizon" | "status";

type Column = { id: string; title: string; droppable: boolean; hint?: string };

const COLUMNS: Record<BoardMode, Column[]> = {
  horizon: [
    ...HORIZONS.map((h) => ({ id: h, title: HORIZON_LABELS[h], droppable: true })),
    { id: "none", title: "No date", droppable: false, hint: "Give these a date or drag them to a horizon" },
  ],
  status: [
    { id: "todo", title: STATUS_LABELS.todo, droppable: true },
    { id: "in_progress", title: STATUS_LABELS.in_progress, droppable: true },
    { id: "done", title: STATUS_LABELS.done, droppable: true, hint: "Finished in the last 14 days" },
  ],
};

function columnOf(item: ItemView, mode: BoardMode): string {
  if (mode === "status") return item.status === "dropped" ? "done" : item.status;
  return item.horizon ?? "none";
}

type Move = { id: string; column: string };

export function Board({ mode, items }: { mode: BoardMode; items: ItemView[] }) {
  const columns = COLUMNS[mode];
  const [, startTransition] = useTransition();
  const [active, setActive] = useState<ItemView | null>(null);
  // Stable id: dnd-kit's own counter differs between server and browser (hydration warning).
  const dndId = useId();
  // Cards jump to their new column at once; the server refresh then confirms (or reverts).
  const [shown, applyMove] = useOptimistic(items, (state, move: Move) =>
    state.map((i) => {
      if (i.id !== move.id) return i;
      return mode === "horizon"
        ? { ...i, horizon: move.column as Horizon, horizonPin: move.column as Horizon }
        : { ...i, status: move.column as ItemView["status"] };
    }),
  );

  const sensors = useSensors(
    // A small movement threshold keeps plain clicks working (they open the item).
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // Long-press on phones, so a swipe still scrolls the columns.
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor, {
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
    }),
  );

  const titleOf = (id: string | number | undefined) =>
    columns.find((c) => c.id === id)?.title ?? "nowhere";
  const itemTitle = (id: string | number) => shown.find((i) => i.id === id)?.title ?? "card";
  const announcements: Announcements = {
    onDragStart: ({ active: a }) => `Picked up “${itemTitle(a.id)}”.`,
    onDragOver: ({ active: a, over }) => `“${itemTitle(a.id)}” is over ${titleOf(over?.id)}.`,
    onDragEnd: ({ active: a, over }) =>
      over ? `Moved “${itemTitle(a.id)}” to ${titleOf(over.id)}.` : `Dropped “${itemTitle(a.id)}”.`,
    onDragCancel: ({ active: a }) => `Cancelled moving “${itemTitle(a.id)}”.`,
  };

  const onDragStart = (e: DragStartEvent) => setActive(shown.find((i) => i.id === e.active.id) ?? null);

  const onDragEnd = (e: DragEndEvent) => {
    setActive(null);
    const item = shown.find((i) => i.id === e.active.id);
    const target = e.over?.id;
    if (!item || typeof target !== "string" || columnOf(item, mode) === target) return;
    startTransition(async () => {
      applyMove({ id: item.id, column: target });
      const result =
        mode === "horizon"
          ? await pinHorizonAction(item.id, target as Horizon)
          : await setStatusAction(item.id, target as ItemView["status"]);
      if (!result.ok) toast.error(result.error);
      else if (mode === "horizon") toast(`Pinned to ${titleOf(target)}`);
      else toast(target === "done" ? `Completed “${item.title}”` : `Moved to ${titleOf(target)}`);
    });
  };

  return (
    <DndContext
      id={dndId}
      sensors={sensors}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => setActive(null)}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable: "Press Space to pick up a card, arrow keys to move it, Space again to drop. Enter opens it.",
        },
      }}
    >
      <div
        className={cn(
          "-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-4 sm:-mx-8 sm:px-8",
          "lg:mx-0 lg:grid lg:snap-none lg:overflow-visible lg:px-0",
          mode === "horizon" ? "lg:grid-cols-5" : "lg:grid-cols-3",
        )}
      >
        {columns.map((col) => (
          <BoardColumn
            key={col.id}
            column={col}
            items={shown.filter((i) => columnOf(i, mode) === col.id)}
            mode={mode}
          />
        ))}
      </div>
      <DragOverlay dropAnimation={null}>{active ? <CardBody item={active} mode={mode} lifted /> : null}</DragOverlay>
    </DndContext>
  );
}

function BoardColumn({ column, items, mode }: { column: Column; items: ItemView[]; mode: BoardMode }) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id, disabled: !column.droppable });
  return (
    <section
      ref={setNodeRef}
      aria-label={column.title}
      className={cn(
        "flex w-[82vw] max-w-80 shrink-0 snap-start flex-col rounded-2xl border bg-muted/30 p-2 transition-colors sm:w-72 lg:w-auto lg:max-w-none",
        isOver && "border-primary/60 bg-primary/5",
      )}
    >
      <h2 className="flex items-center gap-2 px-2 pt-1 pb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {column.title}
        <span className="tabular rounded-full bg-muted px-1.5 text-[11px]">{items.length}</span>
      </h2>
      {column.hint ? <p className="px-2 pb-2 text-xs text-muted-foreground/80">{column.hint}</p> : null}
      <ul className="flex min-h-24 flex-1 flex-col gap-2">
        {items.map((item) => (
          <li key={item.id}>
            <DraggableCard item={item} mode={mode} />
          </li>
        ))}
        {items.length === 0 ? (
          <li className="flex flex-1 items-center justify-center rounded-xl border border-dashed px-3 py-6 text-xs text-muted-foreground">
            {column.droppable ? "Drop cards here" : "Nothing here"}
          </li>
        ) : null}
      </ul>
    </section>
  );
}

function DraggableCard({ item, mode }: { item: ItemView; mode: BoardMode }) {
  const sheet = useItemSheet();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: item.id });
  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      aria-label={`${item.title}. Space to move, Enter to open.`}
      onClick={() => sheet.open(item)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !isDragging) {
          e.preventDefault();
          sheet.open(item);
          return;
        }
        listeners?.onKeyDown?.(e);
      }}
      className={cn(
        "cursor-grab rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:cursor-grabbing",
        isDragging && "opacity-40",
      )}
    >
      <CardBody item={item} mode={mode} />
    </div>
  );
}

function CardBody({ item, mode, lifted }: { item: ItemView; mode: BoardMode; lifted?: boolean }) {
  const now = useNow();
  const label = dateLabel(item, now);
  const done = item.status === "done" || item.status === "dropped";
  return (
    <div
      className={cn(
        "space-y-2 rounded-xl border bg-card p-3 shadow-soft transition-shadow hover:shadow-md",
        lifted && "rotate-1 shadow-lg",
      )}
    >
      <p className={cn("text-sm leading-5 font-medium break-words", done && "text-muted-foreground line-through")}>
        {item.title}
      </p>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
        {label ? (
          <span className={cn("tabular rounded-md px-1.5 py-0.5 font-medium", toneClass[label.tone])}>
            {label.text}
          </span>
        ) : null}
        {item.area ? (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: areaColorValue(item.area.color) }} />
            {item.area.name}
          </span>
        ) : null}
        {item.priority === 1 ? (
          <span className="inline-flex items-center gap-1 text-destructive">
            <Flag className="size-3" aria-hidden />
            High
          </span>
        ) : null}
        {item.subtasks.total ? (
          <span className="tabular inline-flex items-center gap-1">
            <ListChecks className="size-3" aria-hidden />
            {item.subtasks.done}/{item.subtasks.total}
          </span>
        ) : null}
        {item.repeat ? <Repeat className="size-3" aria-label="Repeats" /> : null}
        {mode === "horizon" && item.horizonPin ? <Pin className="size-3" aria-label="Pinned" /> : null}
        {mode === "status" && item.status === "dropped" ? <span>Dropped</span> : null}
      </div>
    </div>
  );
}
