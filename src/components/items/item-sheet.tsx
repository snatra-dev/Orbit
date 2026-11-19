"use client";

import { Loader2, Trash2 } from "lucide-react";
import { createContext, use, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { HORIZON_LABELS, HORIZONS } from "@/lib/horizon";
import { localParts } from "@/lib/time";
import { cn } from "@/lib/utils";
import { ITEM_STATUSES, STATUS_LABELS, type ItemFormInput } from "@/lib/validation/items";
import { saveItemAction } from "@/server/actions/items";
import type { AreaSummary, ItemView } from "@/server/services/items";
import { useItemActions } from "./use-item-actions";

type SheetContextValue = { open: (item: ItemView) => void };
const SheetContext = createContext<SheetContextValue | null>(null);

export function useItemSheet(): SheetContextValue {
  const value = use(SheetContext);
  if (!value) throw new Error("useItemSheet must be used inside ItemSheetProvider");
  return value;
}

/** Hosts the one edit sheet for the whole app; any row can open it. */
export function ItemSheetProvider({ areas, children }: { areas: AreaSummary[]; children: ReactNode }) {
  const [item, setItem] = useState<ItemView | null>(null);
  const [open, setOpen] = useState(false);

  return (
    <SheetContext
      value={{
        open: (next) => {
          setItem(next);
          setOpen(true);
        },
      }}
    >
      {children}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="w-full gap-0 sm:max-w-md">
          {item ? (
            // Keyed so the form resets whenever a different item (or a fresh copy) opens.
            <ItemForm
              key={`${item.id}:${item.updatedAt.getTime()}`}
              item={item}
              areas={areas}
              onClose={() => setOpen(false)}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </SheetContext>
  );
}

function toForm(item: ItemView): ItemFormInput {
  const when = item.type === "event" ? item.startAt : item.dueAt;
  const parts = when ? localParts(when) : null;
  return {
    id: item.id,
    type: item.type,
    title: item.title,
    notes: item.notes ?? "",
    status: item.status,
    priority: item.priority,
    areaId: item.areaId ?? "",
    horizonPin: item.horizonPin ?? "",
    date: parts?.date ?? "",
    time: parts && !item.allDay ? parts.time : "",
    endTime: item.endAt && !item.allDay ? localParts(item.endAt).time : "",
    tags: item.tags.join(", "),
  };
}

const fieldClass =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor} className="text-xs text-muted-foreground">
        {label}
      </Label>
      {children}
    </div>
  );
}

function ItemForm({
  item,
  areas,
  onClose,
}: {
  item: ItemView;
  areas: AreaSummary[];
  onClose: () => void;
}) {
  const [form, setForm] = useState<ItemFormInput>(() => toForm(item));
  const [saving, startSaving] = useTransition();
  const { remove, pending: removing } = useItemActions();
  const set = <K extends keyof ItemFormInput>(key: K, value: ItemFormInput[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const save = () =>
    startSaving(async () => {
      const result = await saveItemAction(form);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success("Saved");
      onClose();
    });

  const isEvent = form.type === "event";

  return (
    <form
      className="flex h-full flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <SheetHeader className="border-b">
        <SheetTitle>Edit {isEvent ? "event" : "task"}</SheetTitle>
        <SheetDescription className="sr-only">Change the details and save.</SheetDescription>
      </SheetHeader>

      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        <div role="radiogroup" aria-label="Type" className="inline-flex rounded-xl border bg-muted/50 p-1">
          {(["task", "event"] as const).map((type) => (
            <button
              key={type}
              type="button"
              role="radio"
              aria-checked={form.type === type}
              onClick={() => set("type", type)}
              className={cn(
                "h-7 rounded-lg px-3 text-sm font-medium text-muted-foreground capitalize transition-colors hover:text-foreground",
                form.type === type && "bg-card text-foreground shadow-soft",
              )}
            >
              {type}
            </button>
          ))}
        </div>

        <Field label="Title" htmlFor="item-title">
          <Input
            id="item-title"
            value={form.title}
            onChange={(e) => set("title", e.target.value)}
            maxLength={300}
            required
          />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label={isEvent ? "Date" : "Due date"} htmlFor="item-date">
            <input
              id="item-date"
              type="date"
              className={fieldClass}
              value={form.date ?? ""}
              onChange={(e) => set("date", e.target.value)}
            />
          </Field>
          <Field label={isEvent ? "Starts (blank = all day)" : "Time (blank = all day)"} htmlFor="item-time">
            <input
              id="item-time"
              type="time"
              className={cn(fieldClass, "tabular")}
              value={form.time ?? ""}
              disabled={!form.date}
              onChange={(e) => set("time", e.target.value)}
            />
          </Field>
          {isEvent ? (
            <Field label="Ends" htmlFor="item-end">
              <input
                id="item-end"
                type="time"
                className={cn(fieldClass, "tabular")}
                value={form.endTime ?? ""}
                disabled={!form.time}
                onChange={(e) => set("endTime", e.target.value)}
              />
            </Field>
          ) : null}
        </div>
        {form.date ? (
          <button
            type="button"
            className="-mt-3 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            onClick={() => setForm((f) => ({ ...f, date: "", time: "", endTime: "" }))}
          >
            Clear date
          </button>
        ) : null}

        <div className="grid grid-cols-2 gap-3">
          <Field label="Area" htmlFor="item-area">
            <select
              id="item-area"
              className={fieldClass}
              value={form.areaId ?? ""}
              onChange={(e) => set("areaId", e.target.value)}
            >
              <option value="">No area</option>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Priority" htmlFor="item-priority">
            <select
              id="item-priority"
              className={fieldClass}
              value={String(form.priority)}
              onChange={(e) => set("priority", Number(e.target.value))}
            >
              <option value="1">P1 · High</option>
              <option value="2">P2 · Normal</option>
              <option value="3">P3 · Low</option>
            </select>
          </Field>
          <Field label="Status" htmlFor="item-status">
            <select
              id="item-status"
              className={fieldClass}
              value={form.status}
              onChange={(e) => set("status", e.target.value as ItemFormInput["status"])}
            >
              {ITEM_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Horizon" htmlFor="item-horizon">
            <select
              id="item-horizon"
              className={fieldClass}
              value={form.horizonPin ?? ""}
              onChange={(e) => set("horizonPin", e.target.value as ItemFormInput["horizonPin"])}
            >
              <option value="">Automatic (from date)</option>
              {HORIZONS.map((h) => (
                <option key={h} value={h}>
                  Pinned: {HORIZON_LABELS[h]}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field label="Tags (comma or space separated)" htmlFor="item-tags">
          <Input
            id="item-tags"
            value={form.tags}
            placeholder="dbms, sem5"
            onChange={(e) => set("tags", e.target.value)}
          />
        </Field>

        <Field label="Notes" htmlFor="item-notes">
          <Textarea
            id="item-notes"
            rows={6}
            value={form.notes}
            placeholder="Links, details, anything useful…"
            onChange={(e) => set("notes", e.target.value)}
          />
        </Field>
      </div>

      <SheetFooter className="flex-row items-center justify-between border-t">
        <Button
          type="button"
          variant="ghost"
          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          disabled={removing}
          onClick={() => remove(item, onClose)}
        >
          <Trash2 aria-hidden />
          Delete
        </Button>
        <Button type="submit" disabled={saving} className="min-w-20">
          {saving ? <Loader2 className="animate-spin" aria-hidden /> : null}
          Save
        </Button>
      </SheetFooter>
    </form>
  );
}
