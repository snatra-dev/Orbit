"use client";

import { CalendarClock, ExternalLink, ImageIcon, Loader2, Mail, MailOpen, Paperclip, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { listOlderEmailsAction, openEmailAction, setEmailUnreadAction } from "@/server/actions/inbox";
import type { FullEmail, MailRow } from "@/server/services/gmail";
import { Body, fmtSent } from "./full-email";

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

function MailItem({ m, onUnread }: { m: MailRow; onUnread: (id: string, unread: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState<FullEmail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();
  const [busy, startBusy] = useTransition();
  const panelId = `mail-${m.messageId}`;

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
            <span className={cn("min-w-0 flex-1 truncate text-sm", m.unread ? "font-semibold" : "text-muted-foreground")}>{m.fromName}</span>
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
              <div className="flex flex-wrap gap-2 border-t px-3 py-2">
                <Button variant="ghost" size="sm" onClick={markUnread} disabled={busy}>
                  <Mail /> Mark unread
                </Button>
                <Button asChild variant="ghost" size="sm">
                  <a href={m.gmailUrl} target="_blank" rel="noreferrer noopener">
                    <ExternalLink /> Open in Gmail
                  </a>
                </Button>
                {m.hasSuggestion ? (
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
}: {
  rows: MailRow[];
  hasMore: boolean;
  canMarkRead: boolean;
  /** Orbit is still fetching older mail in the background (a batch every 15 minutes). */
  loadingOlder: boolean;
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
            <MailItem key={m.messageId} m={m} onUnread={mark} />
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
