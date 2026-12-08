"use client";

import { CalendarClock, CalendarPlus, Check, ExternalLink, ImageIcon, Loader2, Mail, MailOpen, Paperclip, Plus, RefreshCw, X } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { useItemSheet } from "@/components/items/item-sheet";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { addFromEmailAction, emailDraftAction, listOlderEmailsAction, openEmailAction, setEmailUnreadAction } from "@/server/actions/inbox";
import type { FullEmail, MailRow } from "@/server/services/gmail";
import { Body, fmtSent } from "./full-email";
import { ItemFields, type ItemFieldsValue } from "./item-fields";

type AreaOption = { id: string; name: string };

/** Same as EMAILS_PAGE on the server (a full page means there may be more). */
const PAGE = 100;

function listTime(iso: string) {
  const d = new Date(iso);
  const day = (x: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(x);
  if (day(d) === day(new Date())) {
    return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }).format(d);
  }
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" }).format(d);
}

/** "Schedule.pdf, poster.png and 1 picture": what's in the email that Orbit can't show. */
function hiddenParts(m: MailRow) {
  const parts = m.attachments.map((a) => a.name);
  if (m.pictures) parts.push(`${m.pictures} picture${m.pictures === 1 ? "" : "s"}`);
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** The notice shown above an email that has files or pictures. */
function CantShow({ m }: { m: MailRow }) {
  if (!m.attachments.length && !m.pictures) return null;
  return (
    <div
      role="note"
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5 text-sm",
        m.mostlyPicture ? "bg-amber-500/15 text-amber-700 dark:text-amber-300" : "bg-muted/60",
      )}
    >
      <p className="flex min-w-0 items-start gap-2">
        {m.attachments.length ? <Paperclip className="mt-0.5 size-4 shrink-0" aria-hidden /> : <ImageIcon className="mt-0.5 size-4 shrink-0" aria-hidden />}
        <span>
          {m.mostlyPicture ? <b>This email is mostly a picture. </b> : null}
          Orbit can&apos;t show {hiddenParts(m)}.
        </span>
      </p>
      <Button asChild size="sm" variant={m.mostlyPicture ? "default" : "outline"}>
        <a href={m.gmailUrl} target="_blank" rel="noreferrer noopener">
          <ExternalLink /> Open in Gmail
        </a>
      </Button>
    </div>
  );
}

type DraftCard = { key: number; form: ItemFieldsValue };

/** One card's note under its fields: where a dated / undated item goes. */
function whereItGoes(form: ItemFieldsValue) {
  if (form.date !== "") return "Adds it to Orbit and your Google Calendar, with reminders.";
  return form.type === "event" ? "An event needs a date." : "Without a date it's a task in Orbit only (nothing goes to Google Calendar).";
}

/**
 * "Add to Orbit": one card per date found in the email (user, 2026-12-08: a call for papers
 * has several), each with its own fields. Cards can be removed or added; "Add all" saves every
 * card at once. Nothing is saved until then; dated items also go to Google Calendar.
 */
function AddForm({
  m,
  initial,
  fromSuggestion,
  areas,
  onDone,
  onCancel,
}: {
  m: MailRow;
  initial: ItemFieldsValue[];
  fromSuggestion: boolean;
  areas: AreaOption[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const [cards, setCards] = useState<DraftCard[]>(() => initial.map((form, key) => ({ key, form })));
  const [nextKey, setNextKey] = useState(initial.length);
  const [saving, startSaving] = useTransition();
  const sheet = useItemSheet();
  const save = () =>
    startSaving(async () => {
      const res = await addFromEmailAction(
        m.messageId,
        cards.map((c) => ({ ...c.form, areaId: c.form.areaId || null })),
      );
      if (!res.ok) return void toast.error(res.error);
      const [first] = res.data;
      toast.success(res.data.length === 1 ? `Added “${first!.title}”` : `Added ${res.data.length} items from this email`, {
        action: { label: "Open", onClick: () => sheet.openById(first!.id) },
      });
      onDone();
    });
  const update = (key: number, form: ItemFieldsValue) => setCards((prev) => prev.map((c) => (c.key === key ? { ...c, form } : c)));
  const remove = (key: number) => setCards((prev) => prev.filter((c) => c.key !== key));
  const addBlank = () => {
    const last = cards.at(-1)?.form;
    setCards((prev) => [
      ...prev,
      { key: nextKey, form: { title: m.subject.slice(0, 300), type: "task", date: "", time: "", endTime: "", areaId: last?.areaId ?? "", priority: 2 } },
    ]);
    setNextKey((k) => k + 1);
  };
  const many = cards.length > 1;
  return (
    <div role="group" aria-label="Add to Orbit" className="space-y-3 border-t bg-muted/30 px-4 py-3">
      <p className="text-xs text-muted-foreground">
        {fromSuggestion
          ? many
            ? `Orbit found ${cards.length} dates in this email, one card each. `
            : "Filled in from the date Orbit found in this email. "
          : ""}
        Change anything{many ? " on any card, remove the ones you don't want" : ""}, then {many ? "Add all" : "Save"}.
      </p>
      <ol className="space-y-3">
        {cards.map((c, i) => (
          <li key={c.key} aria-label={`Date ${i + 1}`} className="rounded-xl border bg-card p-3">
            {many ? (
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  {i + 1} of {cards.length}
                </span>
                <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => remove(c.key)} disabled={saving}>
                  <X aria-hidden /> Remove
                </Button>
              </div>
            ) : null}
            <ItemFields form={c.form} onChange={(form) => update(c.key, form)} areas={areas} dateOptional />
            <p className="mt-2 text-xs text-muted-foreground">{whereItGoes(c.form)}</p>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={save} disabled={saving || cards.length === 0}>
          {saving ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />} {many ? `Add all (${cards.length})` : "Save"}
        </Button>
        <Button size="sm" variant="outline" onClick={addBlank} disabled={saving}>
          <Plus aria-hidden /> Another date
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function MailItem({ m, areas, onUnread }: { m: MailRow; areas: AreaOption[]; onUnread: (id: string, unread: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState<FullEmail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();
  const [busy, startBusy] = useTransition();
  const panelId = `mail-${m.messageId}`;
  const [draft, setDraft] = useState<{ forms: ItemFieldsValue[]; fromSuggestion: boolean } | null>(null);
  const [added, setAdded] = useState(false);
  const [drafting, startDrafting] = useTransition();
  const startAdd = () =>
    startDrafting(async () => {
      const res = await emailDraftAction(m.messageId);
      if (!res.ok) return void toast.error(res.error);
      setDraft({
        forms: res.data.map(({ fromSuggestion: _f, areaId, ...form }) => ({ ...form, areaId: areaId ?? "" })),
        fromSuggestion: res.data.some((d) => d.fromSuggestion),
      });
    });

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (!next) return;
    if (email) {
      // Already loaded (reopened after Mark unread): just mark it read again.
      if (m.unread) {
        onUnread(m.messageId, false);
        startBusy(async () => void (await setEmailUnreadAction(m.messageId, false)));
      }
      return;
    }
    setError(null);
    startLoading(async () => {
      const res = await openEmailAction(m.messageId);
      if (res.ok) {
        setEmail(res.data);
        onUnread(m.messageId, false);
      } else setError(res.error);
    });
  };

  const markUnread = () =>
    startBusy(async () => {
      const res = await setEmailUnreadAction(m.messageId, true);
      if (!res.ok) return void toast.error(res.error);
      onUnread(m.messageId, true);
      setOpen(false);
      toast.success(res.data.inGmail ? "Marked unread here and in Gmail" : "Marked unread in Orbit");
    });

  const icons = (
    <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
      {m.hasSuggestion ? <CalendarClock className="size-3.5 text-primary" aria-label="A date from this email is in Suggestions" /> : null}
      {m.attachments.length ? <Paperclip className="size-3.5" aria-label={`${m.attachments.length} attachment${m.attachments.length === 1 ? "" : "s"}`} /> : null}
      {m.pictures ? <ImageIcon className={cn("size-3.5", m.mostlyPicture && "text-amber-500")} aria-label={`${m.pictures} picture${m.pictures === 1 ? "" : "s"}`} /> : null}
    </span>
  );

  return (
    <li className={cn("rounded-xl border bg-card transition-colors", open && "ring-1 ring-ring/30")}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {m.unread ? (
          <span role="img" aria-label="Unread" className="mt-2 size-2 shrink-0 rounded-full bg-primary" />
        ) : (
          <span aria-hidden className="mt-2 size-2 shrink-0" />
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className={cn("min-w-0 flex-1 truncate text-sm", m.unread ? "font-semibold" : "text-muted-foreground")}>
              {m.fromName}
              {m.external ? (
                <span
                  title="From outside BITS. Orbit doesn't look for dates in these; use Add to Orbit if one matters."
                  className="ml-2 inline-block rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-px align-middle text-[10px] font-medium tracking-wide text-amber-700 uppercase dark:text-amber-300"
                >
                  External
                </span>
              ) : null}
            </span>
            {icons}
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{listTime(m.sentAt)}</span>
          </span>
          <span className={cn("block truncate text-sm", m.unread ? "font-medium" : "")}>{m.subject}</span>
          {!open && m.preview ? <span className="block truncate text-xs text-muted-foreground">{m.preview}</span> : null}
        </span>
      </button>

      {open ? (
        <section id={panelId} aria-label="Email" className="border-t">
          <CantShow m={m} />
          {loading ? (
            <p className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden /> Loading the email from Gmail…
            </p>
          ) : error ? (
            <p role="alert" className="px-4 py-4 text-sm text-destructive">
              {error}
            </p>
          ) : email ? (
            <>
              <p className="px-4 pt-3 text-xs text-muted-foreground">
                {email.from} · <span className="tabular-nums">{fmtSent(email.date)}</span>
              </p>
              <div className="max-h-[60vh] overflow-y-auto px-4 py-3 text-sm leading-relaxed break-words whitespace-pre-wrap">
                {email.text ? <Body text={email.text} snippet="" /> : <span className="text-muted-foreground">This email has no text.</span>}
              </div>
              {draft ? (
                <AddForm
                  m={m}
                  initial={draft.forms}
                  fromSuggestion={draft.fromSuggestion}
                  areas={areas}
                  onDone={() => {
                    setDraft(null);
                    setAdded(true);
                  }}
                  onCancel={() => setDraft(null)}
                />
              ) : null}
              <div className="flex flex-wrap gap-2 border-t px-3 py-2">
                {draft ? null : added ? (
                  <span className="inline-flex items-center gap-1.5 px-2 text-sm text-muted-foreground">
                    <Check className="size-4" aria-hidden /> Added to Orbit
                  </span>
                ) : (
                  <Button variant="secondary" size="sm" onClick={startAdd} disabled={drafting}>
                    {drafting ? <Loader2 className="animate-spin" aria-hidden /> : <CalendarPlus aria-hidden />} Add to Orbit
                  </Button>
                )}
                <Button variant="ghost" size="sm" onClick={markUnread} disabled={busy}>
                  <Mail /> Mark unread
                </Button>
                <Button asChild variant="ghost" size="sm">
                  <a href={m.gmailUrl} target="_blank" rel="noreferrer noopener">
                    <ExternalLink /> Open in Gmail
                  </a>
                </Button>
                {m.hasSuggestion && !added && !draft ? (
                  <Button asChild variant="ghost" size="sm">
                    <Link href="/inbox">
                      <CalendarClock /> See the date found
                    </Link>
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}
        </section>
      ) : null}
    </li>
  );
}

/**
 * The Inbox's All mail tab: every email the scan read, newest first. Opening one fetches it
 * from Gmail (shown as plain text, never HTML) and marks it read, in Gmail too when allowed.
 */
export function MailList({
  rows: firstPage,
  hasMore: firstHasMore,
  canMarkRead,
  loadingOlder,
  areas,
}: {
  rows: MailRow[];
  hasMore: boolean;
  canMarkRead: boolean;
  /** Orbit is still fetching older mail in the background (a batch every 15 minutes). */
  loadingOlder: boolean;
  /** For the Add to Orbit form. */
  areas: AreaOption[];
}) {
  const [rows, setRows] = useState(firstPage);
  const [hasMore, setHasMore] = useState(firstHasMore);
  const [paging, startPaging] = useTransition();
  const [unread, setUnread] = useState(() => new Map(firstPage.map((r) => [r.messageId, r.unread])));
  const showOlder = () =>
    startPaging(async () => {
      const last = rows.at(-1);
      if (!last) return;
      const res = await listOlderEmailsAction({ sentAt: last.sentAt, id: last.id });
      if (!res.ok) return void toast.error(res.error);
      setRows((prev) => [...prev, ...res.data]);
      setUnread((prev) => new Map([...prev, ...res.data.map((r) => [r.messageId, r.unread] as const)]));
      setHasMore(res.data.length >= PAGE);
    });
  /** "Unread only" keeps the emails that were unread when it was switched on, so one you
   * open doesn't vanish while you're reading it. */
  const [unreadFilter, setUnreadFilter] = useState<Set<string> | null>(null);
  const onlyUnread = unreadFilter !== null;
  const mark = (id: string, value: boolean) => setUnread((prev) => new Map(prev).set(id, value));
  const shown = rows.map((r) => ({ ...r, unread: unread.get(r.messageId) ?? r.unread })).filter((r) => !unreadFilter || unreadFilter.has(r.messageId));
  const toggleFilter = () => setUnreadFilter(onlyUnread ? null : new Set([...unread].filter(([, u]) => u).map(([id]) => id)));

  return (
    <div className="space-y-3">
      {!canMarkRead ? (
        <div role="note" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/50 px-3 py-2.5 text-sm">
          <span>Opening an email marks it read in Orbit only. Reconnect Gmail once to also mark it read in Gmail.</span>
          <Button asChild size="sm" variant="outline">
            <a href="/api/google/connect?purpose=gmail">
              <RefreshCw /> Reconnect Gmail
            </a>
          </Button>
        </div>
      ) : null}
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="text-muted-foreground tabular-nums">
          {rows.length} email{rows.length === 1 ? "" : "s"}, newest first
        </span>
        <Button variant="ghost" size="sm" aria-pressed={onlyUnread} onClick={toggleFilter}>
          {onlyUnread ? <MailOpen /> : <Mail />} {onlyUnread ? "Show all" : "Unread only"}
        </Button>
      </div>
      {shown.length ? (
        <ul className="space-y-2">
          {shown.map((m) => (
            <MailItem key={m.messageId} m={m} areas={areas} onUnread={mark} />
          ))}
        </ul>
      ) : (
        <p className="py-8 text-center text-sm text-muted-foreground">{onlyUnread ? "No unread emails." : "No emails yet. They appear after the next scan."}</p>
      )}
      {hasMore ? (
        <div className="flex justify-center pt-1">
          <Button variant="outline" onClick={showOlder} disabled={paging}>
            {paging ? <Loader2 className="animate-spin" aria-hidden /> : null} Show older emails
          </Button>
        </div>
      ) : null}
      {loadingOlder ? (
        <p className="text-center text-xs text-muted-foreground">Still fetching older mail from Gmail, a batch every 15 minutes, until the past 60 days are here.</p>
      ) : null}
    </div>
  );
}
