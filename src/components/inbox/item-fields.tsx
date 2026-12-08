"use client";

import { fieldClass } from "@/components/items/item-form";
import { cn } from "@/lib/utils";

/** The add form's values, as local (IST) date and times. `areaId` "" = no area. */
export type ItemFieldsValue = {
  title: string;
  type: "task" | "event";
  date: string;
  time: string;
  endTime: string;
  areaId: string;
  priority: number;
};

/**
 * Title, kind, area, date and times: the form behind Suggestions → Edit and All mail →
 * Add to Orbit. With `dateOptional`, a task may be saved without a date.
 */
export function ItemFields({
  form,
  onChange,
  areas,
  dateOptional = false,
  className,
}: {
  form: ItemFieldsValue;
  onChange: (next: ItemFieldsValue) => void;
  areas: { id: string; name: string }[];
  dateOptional?: boolean;
  className?: string;
}) {
  const set = (patch: Partial<ItemFieldsValue>) => onChange({ ...form, ...patch });
  const priority = (
    <label className="space-y-1">
      <span className="text-xs text-muted-foreground">Priority</span>
      <select className={fieldClass} value={form.priority} onChange={(e) => set({ priority: Number(e.target.value) })}>
        <option value={1}>P1 · High</option>
        <option value={2}>P2 · Normal</option>
        <option value={3}>P3 · Low</option>
      </select>
    </label>
  );
  return (
    <div className={cn("grid gap-3 sm:grid-cols-2", className)}>
      <label className="space-y-1 sm:col-span-2">
        <span className="text-xs text-muted-foreground">Title</span>
        <input className={fieldClass} value={form.title} onChange={(e) => set({ title: e.target.value })} />
      </label>
      <label className="space-y-1">
        <span className="text-xs text-muted-foreground">Kind</span>
        <select className={fieldClass} value={form.type} onChange={(e) => set({ type: e.target.value as "task" | "event" })}>
          <option value="task">Deadline (task)</option>
          <option value="event">Event</option>
        </select>
      </label>
      <label className="space-y-1">
        <span className="text-xs text-muted-foreground">Area</span>
        <select className={fieldClass} value={form.areaId} onChange={(e) => set({ areaId: e.target.value })}>
          <option value="">No area</option>
          {areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1">
        <span className="text-xs text-muted-foreground">
          Date{dateOptional && form.type === "task" ? " (optional)" : ""}
        </span>
        <input type="date" className={fieldClass} value={form.date} onChange={(e) => set({ date: e.target.value })} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className="text-xs text-muted-foreground">{form.type === "event" ? "Starts" : "Time"}</span>
          <input type="time" className={fieldClass} value={form.time} onChange={(e) => set({ time: e.target.value })} />
        </label>
        {form.type === "event" ? (
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Ends</span>
            <input type="time" className={fieldClass} value={form.endTime} onChange={(e) => set({ endTime: e.target.value })} />
          </label>
        ) : (
          priority
        )}
      </div>
      {/* Events have an end time in that row, so their priority gets its own. */}
      {form.type === "event" ? <div className="grid grid-cols-2 gap-2 sm:col-start-2">{priority}</div> : null}
    </div>
  );
}
