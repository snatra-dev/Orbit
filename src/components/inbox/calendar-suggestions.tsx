"use client";

import { CalendarDays, Check, ExternalLink, Loader2, Pencil, X } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { localParts } from "@/lib/time";
import {
  addCalendarSuggestionAction,
  dismissAllCalendarSuggestionsAction,
  dismissCalendarSuggestionAction,
  restoreCalendarSuggestionAction,
} from "@/server/actions/inbox";
import { ItemFields, type ItemFieldsValue } from "./item-fields";

export type CalendarSuggestionData = {
  id: string;
  title: string;
  calendarName: string;
  startAt: string;
  endAt: string | null;
  allDay: boolean;
  link: string | null;
};

const fmtDay = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" }).format(new Date(iso));

function when(s: CalendarSuggestionData) {
  const start = `${fmtDay(s.startAt)}${s.allDay ? "" : `, ${localParts(new Date(s.startAt)).time}`}`;
  if (!s.endAt) return start;
  const sameDay = localParts(new Date(s.endAt)).date === localParts(new Date(s.startAt)).date;
  return sameDay && !s.allDay ? `${start}–${localParts(new Date(s.endAt)).time}` : `${start} → ${fmtDay(s.endAt)}`;
}

function Card({ s, areas, onGone }: { s: CalendarSuggestionData; areas: { id: string; name: string }[]; onGone: (id: string, gone: boolean) => void }) {
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const start = localParts(new Date(s.startAt));
  const [form, setForm] = useState<ItemFieldsValue>({
    title: s.title,
    type: "event",
    date: start.date,
    time: s.allDay ? "" : start.time,
    endTime: s.endAt && !s.allDay ? localParts(new Date(s.endAt)).time : "",
    areaId: "",
    priority: 2,
  });

  const add = (withEdits: boolean) =>
    startTransition(async () => {
      const res = await addCalendarSuggestionAction(s.id, withEdits ? { ...form, areaId: form.areaId || null } : undefined);
      if (!res.ok) return void toast.error(res.error);
      onGone(s.id, true);
      toast.success(`Added “${res.data.title}” to Orbit`);
    });

  const dismiss = () =>
    startTransition(async () => {
      const res = await dismissCalendarSuggestionAction(s.id);
      if (!res.ok) return void toast.error(res.error);
      onGone(s.id, true);
      toast.success(`Dismissed “${s.title}”`, {
        action: {
          label: "Undo",
          onClick: () =>
            void restoreCalendarSuggestionAction(s.id).then((back) => {
              if (back.ok) onGone(s.id, false);
            }),
        },
      });
    });

  return (
    <li className="rounded-2xl border bg-card p-4 shadow-soft sm:p-5">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 font-medium">
          <CalendarDays className="size-3" aria-hidden /> Google Calendar · {s.calendarName}
        </span>
      </div>
      <h3 className="mt-1.5 text-base font-medium">{s.title}</h3>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="text-primary tabular-nums">{when(s)}</span>
        {s.link ? (
          <a href={s.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground hover:underline">
            Open in Google Calendar <ExternalLink className="size-3" aria-hidden />
          </a>
        ) : null}
      </p>

      {editing ? <ItemFields form={form} onChange={setForm} areas={areas} className="mt-4" /> : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {editing ? (
          <>
            <Button disabled={pending} onClick={() => add(true)}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />} Save and add
            </Button>
            <Button variant="ghost" disabled={pending} onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            <Button disabled={pending} onClick={() => add(false)}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />} Add to Orbit
            </Button>
            <Button variant="outline" disabled={pending} onClick={() => setEditing(true)}>
              <Pencil aria-hidden /> Edit
            </Button>
            <Button variant="ghost" className="ml-auto text-muted-foreground" disabled={pending} onClick={dismiss}>
              <X aria-hidden /> Dismiss
            </Button>
          </>
        )}
      </div>
    </li>
  );
}

/**
 * Inbox → "From your Google Calendar": events the user put in their own calendars. Adding one
 * makes it an Orbit item (Calendar, Board, reminders) without a second copy in Google.
 */
export function CalendarSuggestions({ rows, areas }: { rows: CalendarSuggestionData[]; areas: { id: string; name: string }[] }) {
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [pending, startTransition] = useTransition();
  const shown = rows.filter((r) => !gone.has(r.id));
  if (shown.length === 0) return null;
  const mark = (id: string, isGone: boolean) =>
    setGone((prev) => {
      const next = new Set(prev);
      if (isGone) next.add(id);
      else next.delete(id);
      return next;
    });
  const dismissAll = () =>
    startTransition(async () => {
      const ids = shown.map((r) => r.id);
      const res = await dismissAllCalendarSuggestionsAction(ids);
      if (!res.ok) return void toast.error(res.error);
      setGone((prev) => new Set([...prev, ...ids]));
      toast.success(`Dismissed ${res.data} calendar event${res.data === 1 ? "" : "s"}`);
    });

  return (
    <section aria-labelledby="gcal-suggestions" className="mb-6">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 id="gcal-suggestions" className="text-sm font-medium text-muted-foreground">
          From your Google Calendar <span className="tabular-nums">({shown.length})</span>
        </h2>
        {shown.length > 1 ? (
          <Button variant="ghost" size="sm" className="text-muted-foreground" disabled={pending} onClick={dismissAll}>
            Dismiss all
          </Button>
        ) : null}
      </div>
      <ul className="space-y-3">
        {shown.map((s) => (
          <Card key={s.id} s={s} areas={areas} onGone={mark} />
        ))}
      </ul>
    </section>
  );
}
