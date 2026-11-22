"use client";

import { CalendarClock, Check, ExternalLink, GitMerge, Loader2, Mail, Pencil, X } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { AreaIcon } from "@/components/area-icon";
import { fieldClass } from "@/components/items/item-form";
import { Button } from "@/components/ui/button";
import { localParts } from "@/lib/time";
import { cn } from "@/lib/utils";
import { FullEmail } from "./full-email";
import {
  approveCandidateAction,
  mergeCandidateAction,
  rejectCandidateAction,
  restoreCandidateAction,
} from "@/server/actions/inbox";

export type CandidateCardData = {
  id: string;
  type: "task" | "event";
  title: string;
  at: string | null;
  endAt: string | null;
  allDay: boolean;
  confidence: number;
  snippet: string;
  emailSubject: string;
  emailFrom: string;
  emailDate: string;
  gmailUrl: string;
  area: { id: string; name: string; color: string; icon: string } | null;
  duplicateOf: { id: string; title: string; at: string | null } | null;
};

export type AreaOption = { id: string; name: string };
export type ItemOption = { id: string; title: string; at: string | null };

const fmtDay = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" }).format(new Date(iso));

function when(at: string | null, end: string | null, allDay: boolean) {
  if (!at) return "No date";
  const start = `${fmtDay(at)}${allDay ? "" : `, ${localParts(new Date(at)).time}`}`;
  if (!end) return start;
  const sameDay = localParts(new Date(end)).date === localParts(new Date(at)).date;
  return sameDay && !allDay ? `${start}–${localParts(new Date(end)).time}` : `${start} → ${fmtDay(end)}`;
}

function confidenceLabel(c: number) {
  if (c >= 0.75) return { text: "Likely", tone: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" };
  if (c >= 0.5) return { text: "Maybe", tone: "bg-amber-500/15 text-amber-600 dark:text-amber-400" };
  return { text: "Unsure", tone: "bg-muted text-muted-foreground" };
}

function sentAgo(iso: string) {
  const hours = Math.round((Date.now() - new Date(iso).getTime()) / 3_600_000);
  if (hours < 1) return "just now";
  if (hours < 24) return `${hours} h ago`;
  return fmtDay(iso);
}

export function CandidateCard({ c, areas, items }: { c: CandidateCardData; areas: AreaOption[]; items: ItemOption[] }) {
  const [pending, startTransition] = useTransition();
  const [mode, setMode] = useState<"view" | "edit" | "merge">("view");
  const [gone, setGone] = useState(false);
  const local = c.at ? localParts(new Date(c.at)) : null;
  const [form, setForm] = useState({
    title: c.title,
    type: c.type,
    date: local?.date ?? "",
    time: c.allDay || !local ? "" : local.time,
    endTime: c.endAt && !c.allDay ? localParts(new Date(c.endAt)).time : "",
    areaId: c.area?.id ?? "",
    priority: 2,
  });
  const [mergeInto, setMergeInto] = useState(c.duplicateOf?.id ?? "");
  const conf = confidenceLabel(c.confidence);

  const done = (message: string, undo?: () => void) => {
    setGone(true);
    toast.success(message, undo ? { action: { label: "Undo", onClick: undo } } : undefined);
  };

  const approve = (withEdits: boolean) =>
    startTransition(async () => {
      const res = await approveCandidateAction(
        c.id,
        withEdits ? { ...form, areaId: form.areaId || null, type: form.type } : undefined,
      );
      if (res.ok) done(`Added “${res.data.title}”`);
      else toast.error(res.error);
    });

  const merge = () =>
    startTransition(async () => {
      if (!mergeInto) return;
      const res = await mergeCandidateAction(c.id, mergeInto);
      if (res.ok) done(`Added the email to “${res.data.title}”`);
      else toast.error(res.error);
    });

  const reject = () =>
    startTransition(async () => {
      const res = await rejectCandidateAction(c.id);
      if (res.ok)
        done(`Dismissed “${c.title}”`, () =>
          startTransition(async () => {
            const back = await restoreCandidateAction(c.id);
            if (back.ok) setGone(false);
          }),
        );
      else toast.error(res.error);
    });

  if (gone) return null;

  return (
    <li className="rounded-2xl border bg-card p-4 shadow-soft sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="rounded-md bg-muted px-1.5 py-0.5 font-medium">{c.type === "task" ? "Deadline" : "Event"}</span>
            <span className={cn("rounded-md px-1.5 py-0.5 font-medium", conf.tone)} title={`Confidence ${Math.round(c.confidence * 100)}%`}>
              {conf.text}
            </span>
            {c.area ? (
              <span className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5">
                <AreaIcon icon={c.area.icon} color={c.area.color} className="size-3" /> {c.area.name}
              </span>
            ) : null}
          </div>
          <h2 className="text-base font-medium">{c.title}</h2>
          <p className="flex items-center gap-1.5 text-sm text-primary">
            <CalendarClock className="size-4" aria-hidden />
            <span className="tabular-nums">{when(c.at, c.endAt, c.allDay)}</span>
          </p>
        </div>
      </div>

      <blockquote className="mt-3 rounded-xl border-l-2 border-primary/40 bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
        “{c.snippet}”
      </blockquote>
      <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <Mail className="size-3.5" aria-hidden />
        <span className="min-w-0 truncate">
          {c.emailFrom} · “{c.emailSubject}” · {sentAgo(c.emailDate)}
        </span>
        <a href={c.gmailUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-foreground hover:underline">
          Open in Gmail <ExternalLink className="size-3" aria-hidden />
        </a>
      </p>
      <FullEmail candidateId={c.id} snippet={c.snippet} />

      {c.duplicateOf && mode === "view" ? (
        <p className="mt-3 rounded-xl bg-amber-500/10 px-3 py-2 text-sm">
          Looks like <span className="font-medium">“{c.duplicateOf.title}”</span>
          {c.duplicateOf.at ? ` (${fmtDay(c.duplicateOf.at)})` : ""}, which you already have.
        </p>
      ) : null}

      {mode === "edit" ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 sm:col-span-2">
            <span className="text-xs text-muted-foreground">Title</span>
            <input className={fieldClass} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          </label>
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Kind</span>
            <select className={fieldClass} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as "task" | "event" })}>
              <option value="task">Deadline (task)</option>
              <option value="event">Event</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Area</span>
            <select className={fieldClass} value={form.areaId} onChange={(e) => setForm({ ...form, areaId: e.target.value })}>
              <option value="">No area</option>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Date</span>
            <input type="date" className={fieldClass} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">{form.type === "event" ? "Starts" : "Time"}</span>
              <input type="time" className={fieldClass} value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
            </label>
            {form.type === "event" ? (
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">Ends</span>
                <input type="time" className={fieldClass} value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />
              </label>
            ) : (
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">Priority</span>
                <select className={fieldClass} value={form.priority} onChange={(e) => setForm({ ...form, priority: Number(e.target.value) })}>
                  <option value={1}>P1 · High</option>
                  <option value={2}>P2 · Normal</option>
                  <option value={3}>P3 · Low</option>
                </select>
              </label>
            )}
          </div>
        </div>
      ) : null}

      {mode === "merge" ? (
        <div className="mt-4 space-y-1">
          <span className="text-xs text-muted-foreground">Add this email to</span>
          <select aria-label="Item to merge into" className={fieldClass} value={mergeInto} onChange={(e) => setMergeInto(e.target.value)}>
            <option value="">Choose an item…</option>
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.title}
                {i.at ? ` · ${fmtDay(i.at)}` : ""}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">The item keeps its own date; the email link and snippet are added to it.</p>
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {mode === "view" ? (
          <>
            <Button disabled={pending} onClick={() => approve(false)}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />} Approve
            </Button>
            <Button variant="outline" disabled={pending} onClick={() => setMode("edit")}>
              <Pencil aria-hidden /> Edit
            </Button>
            <Button variant={c.duplicateOf ? "secondary" : "ghost"} disabled={pending} onClick={() => setMode("merge")}>
              <GitMerge aria-hidden /> Merge
            </Button>
            <Button variant="ghost" className="ml-auto text-muted-foreground" disabled={pending} onClick={reject}>
              <X aria-hidden /> Dismiss
            </Button>
          </>
        ) : (
          <>
            <Button disabled={pending || (mode === "merge" && !mergeInto)} onClick={() => (mode === "edit" ? approve(true) : merge())}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />}
              {mode === "edit" ? "Save and approve" : "Merge"}
            </Button>
            <Button variant="ghost" disabled={pending} onClick={() => setMode("view")}>
              Cancel
            </Button>
          </>
        )}
      </div>
    </li>
  );
}
