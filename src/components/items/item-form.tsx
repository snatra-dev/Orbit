"use client";

import { Loader2, Repeat, Trash2 } from "lucide-react";
import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { CalendarSyncNote } from "./calendar-sync-note";
import { Textarea } from "@/components/ui/textarea";
import { HORIZON_LABELS, HORIZONS } from "@/lib/horizon";
import { describeRecurrence, parseRRule, WEEKDAY_SHORT, WEEKDAYS, weekdayCode } from "@/lib/recurrence";
import { localParts } from "@/lib/time";
import { cn } from "@/lib/utils";
import { ITEM_STATUSES, STATUS_LABELS, type ItemFormInput } from "@/lib/validation/items";
import { saveItemAction, stopRepeatingAction } from "@/server/actions/items";
import type { AreaSummary, ItemView } from "@/server/services/items";
import { Checklist } from "./checklist";
import { ItemReminders } from "./item-reminders";
import { LinksEditor } from "./links-editor";
import { useItemActions } from "./use-item-actions";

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
    links: item.links.map((l) => ({ url: l.url, label: l.label ?? "" })),
    repeatFreq: "",
    repeatInterval: 1,
    repeatDays: [],
    repeatUntil: "",
    applyToSeries: false,
  };
}

export const fieldClass =
  "h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30";

export function Field({ label, htmlFor, children }: { label: string; htmlFor: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={htmlFor} className="text-xs text-muted-foreground">
        {label}
      </Label>
      {children}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2.5">
      <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</h3>
      {children}
    </section>
  );
}

export function ItemForm({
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
  const [stopping, startStopping] = useTransition();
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
      toast.success(form.repeatFreq ? "Saved · repeating" : "Saved");
      onClose();
    });

  const stopRepeating = () =>
    startStopping(async () => {
      const result = await stopRepeatingAction(item.id);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      const n = result.data.removed;
      toast.success(n ? `Stopped repeating · removed ${n} later ${n === 1 ? "one" : "ones"}` : "Stopped repeating");
      onClose();
    });

  const isEvent = form.type === "event";
  const unit = { daily: "days", weekly: "weeks", monthly: "months", "": "" }[form.repeatFreq];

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

      <div className="flex-1 space-y-6 overflow-y-auto p-4">
        <div className="space-y-5">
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
                value={form.date}
                onChange={(e) => set("date", e.target.value)}
              />
            </Field>
            <Field label={isEvent ? "Starts (blank = all day)" : "Time (blank = all day)"} htmlFor="item-time">
              <input
                id="item-time"
                type="time"
                className={cn(fieldClass, "tabular")}
                value={form.time}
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
                  value={form.endTime}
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
              onClick={() => setForm((f) => ({ ...f, date: "", time: "", endTime: "", repeatFreq: "" }))}
            >
              Clear date
            </button>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <Field label="Area" htmlFor="item-area">
              <select
                id="item-area"
                className={fieldClass}
                value={form.areaId}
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
                value={form.horizonPin}
                onChange={(e) => set("horizonPin", e.target.value)}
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
        </div>

        <Section title="Repeat">
          {item.repeat ? (
            <div className="space-y-3 rounded-xl border bg-muted/30 p-3">
              <p className="flex items-center gap-2 text-sm">
                <Repeat className="size-4 text-primary" aria-hidden />
                {describeRecurrence(parseRRule(item.repeat), item.occurrenceOn ?? undefined)}
              </p>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={form.applyToSeries}
                  onChange={(e) => set("applyToSeries", e.target.checked)}
                />
                Apply my changes to the later ones too
              </label>
              <Button type="button" variant="outline" size="sm" disabled={stopping} onClick={stopRepeating}>
                {stopping ? <Loader2 className="animate-spin" aria-hidden /> : null}
                Stop repeating after this one
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <select
                id="item-repeat"
                aria-label="Repeat"
                className={fieldClass}
                value={form.repeatFreq}
                disabled={!form.date}
                onChange={(e) => {
                  const freq = e.target.value as ItemFormInput["repeatFreq"];
                  setForm((f) => ({
                    ...f,
                    repeatFreq: freq,
                    repeatDays: freq === "weekly" && f.date && !f.repeatDays.length ? [weekdayCode(f.date)] : f.repeatDays,
                  }));
                }}
              >
                <option value="">{form.date ? "Doesn't repeat" : "Doesn't repeat (set a date first)"}</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
              {form.repeatFreq ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label={`Every … ${unit}`} htmlFor="item-repeat-interval">
                      <input
                        id="item-repeat-interval"
                        type="number"
                        min={1}
                        max={365}
                        className={cn(fieldClass, "tabular")}
                        value={form.repeatInterval}
                        onChange={(e) => set("repeatInterval", Number(e.target.value) || 1)}
                      />
                    </Field>
                    <Field label="Until (optional)" htmlFor="item-repeat-until">
                      <input
                        id="item-repeat-until"
                        type="date"
                        className={fieldClass}
                        value={form.repeatUntil}
                        min={form.date}
                        onChange={(e) => set("repeatUntil", e.target.value)}
                      />
                    </Field>
                  </div>
                  {form.repeatFreq === "weekly" ? (
                    <div role="group" aria-label="On these days" className="flex flex-wrap gap-1.5">
                      {WEEKDAYS.map((d) => {
                        const on = form.repeatDays.includes(d);
                        return (
                          <button
                            key={d}
                            type="button"
                            aria-pressed={on}
                            onClick={() =>
                              set("repeatDays", on ? form.repeatDays.filter((x) => x !== d) : [...form.repeatDays, d])
                            }
                            className={cn(
                              "h-8 min-w-11 rounded-lg border px-2 text-xs font-medium transition-colors",
                              on ? "border-primary bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
                            )}
                          >
                            {WEEKDAY_SHORT[d]}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    Each date becomes its own item (8 weeks ahead at a time), so you can tick them off one by one.
                  </p>
                </>
              ) : null}
            </div>
          )}
        </Section>

        <Section title="Reminders">
          <ItemReminders itemId={item.id} />
        </Section>

        <Section title="Checklist">
          <Checklist itemId={item.id} initial={item.checklist} />
        </Section>

        <Section title="Links">
          <LinksEditor links={form.links} onChange={(links) => set("links", links)} />
        </Section>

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
            rows={5}
            value={form.notes}
            placeholder="Details, anything useful…"
            onChange={(e) => set("notes", e.target.value)}
          />
        </Field>
        <CalendarSyncNote status={item.gcalSyncStatus} error={item.gcalError} />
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
