import { Inbox, MailX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import {
  CalendarSuggestions,
  type CalendarSuggestionData,
} from "@/components/inbox/calendar-suggestions";
import {
  CandidateCard,
  type CandidateCardData,
} from "@/components/inbox/candidate-card";
import { CandidateGroup } from "@/components/inbox/candidate-group";
import { MailList } from "@/components/inbox/mail-list";
import { ScanButton } from "@/components/inbox/scan-button";
import { EmptyState, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { requireUserOrRedirect } from "@/server/auth";
import { listAreas } from "@/server/services/areas";
import {
  listCalendarSuggestions,
  type CalendarSuggestionRow,
} from "@/server/services/calendar-suggestions";
import {
  listCandidates,
  type CandidateView,
} from "@/server/services/candidates";
import {
  canMarkRead,
  countUnreadEmails,
  EMAILS_PAGE,
  listEmails,
  toMailRow,
} from "@/server/services/gmail";
import { getConnection } from "@/server/services/google";
import { listItems } from "@/server/services/items";

export const metadata: Metadata = { title: "Inbox" };

const iso = (d: Date | null) => (d ? d.toISOString() : null);

function toCard(c: CandidateView): CandidateCardData {
  return {
    id: c.id,
    type: c.type,
    title: c.title,
    at: iso(c.dueAt ?? c.startAt),
    endAt: iso(c.endAt),
    allDay: c.allDay,
    confidence: c.confidence,
    snippet: c.snippet,
    emailSubject: c.emailSubject,
    emailFrom: c.emailFrom,
    emailDate: c.emailDate.toISOString(),
    gmailUrl: c.gmailUrl,
    area: c.suggestedArea,
    duplicateOf: c.duplicateOf
      ? {
          id: c.duplicateOf.id,
          title: c.duplicateOf.title,
          at: iso(c.duplicateOf.dueAt ?? c.duplicateOf.startAt),
        }
      : null,
  };
}

/** Suggestions from the same email side by side (in date order), for "Add all". */
function byEmail(rows: CandidateView[]): CandidateView[][] {
  const groups = new Map<string, CandidateView[]>();
  for (const c of rows)
    groups.set(c.gmailMessageId, [...(groups.get(c.gmailMessageId) ?? []), c]);
  return [...groups.values()];
}

const toCalendarCard = (s: CalendarSuggestionRow): CalendarSuggestionData => ({
  id: s.id,
  title: s.title,
  calendarName: s.calendarName,
  startAt: s.startAt.toISOString(),
  endAt: iso(s.endAt),
  allDay: s.allDay,
  link: s.link,
});

const lastScan = (d: Date | null | undefined) =>
  d
    ? `Last scan ${new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(d)}`
    : "Not scanned yet";

function Tabs({
  active,
  pending,
  unread,
}: {
  active: "suggestions" | "mail";
  pending: number;
  unread: number;
}) {
  const tab = (
    key: "suggestions" | "mail",
    href: string,
    label: string,
    n: number,
  ) => (
    <Link
      href={href}
      aria-current={active === key ? "page" : undefined}
      className={cn(
        "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition-colors",
        active === key
          ? "bg-background font-medium shadow-sm"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
      {n ? (
        <span className="rounded-full bg-primary/15 px-1.5 text-xs text-primary tabular-nums">
          {n > 99 ? "99+" : n}
        </span>
      ) : null}
    </Link>
  );
  return (
    <nav
      aria-label="Inbox"
      className="mb-4 inline-flex gap-1 rounded-xl bg-muted p-1"
    >
      {tab("suggestions", "/inbox", "Suggestions", pending)}
      {tab("mail", "/inbox?tab=mail", "All mail", unread)}
    </nav>
  );
}

/**
 * Inbox: Suggestions (dates found in Gmail and events from the user's own Google calendars;
 * nothing reaches the tracker until approved) and
 * All mail (every email the scan read, to read in Orbit).
 */
export default async function InboxPage({ searchParams }: PageProps<"/inbox">) {
  await requireUserOrRedirect();
  const tab = (await searchParams).tab === "mail" ? "mail" : "suggestions";
  const now = new Date();
  const [gmail, pending, unread, fromCalendar] = await Promise.all([
    getConnection("gmail"),
    listCandidates("pending"),
    countUnreadEmails(),
    listCalendarSuggestions(),
  ]);
  const waiting = pending.length + fromCalendar.length;

  const header = {
    title: "Inbox",
    subtitle: gmail
      ? `${gmail.googleEmail} · ${lastScan(gmail.lastSyncAt)}`
      : "Your email, and the dates found in it",
    actions: gmail ? <ScanButton /> : null,
  };

  if (!gmail) {
    const areas = fromCalendar.length ? await listAreas() : [];
    return (
      <Page {...header}>
        <CalendarSuggestions
          rows={fromCalendar.map(toCalendarCard)}
          areas={areas.map((a) => ({ id: a.id, name: a.name }))}
        />
        <EmptyState icon={MailX} title="Gmail isn't connected">
          <span className="block">
            Connect Gmail and Orbit will look for deadlines and events in new
            mail and list them here for you to check.
          </span>
          <Button asChild className="mt-4">
            <Link href="/settings#gmail">Connect Gmail in Settings</Link>
          </Button>
        </EmptyState>
      </Page>
    );
  }

  if (tab === "mail") {
    const [rows, areas] = await Promise.all([listEmails(), listAreas()]);
    return (
      <Page {...header}>
        <Tabs active="mail" pending={waiting} unread={unread} />
        <MailList
          rows={rows.map(toMailRow)}
          hasMore={rows.length === EMAILS_PAGE}
          canMarkRead={canMarkRead(gmail)}
          loadingOlder={!gmail.gmailBackfillDone}
          areas={areas.map((a) => ({ id: a.id, name: a.name }))}
        />
      </Page>
    );
  }

  const [areas, open] = await Promise.all([
    listAreas(),
    listItems({ status: "open" }, { now }),
  ]);
  const areaOptions = areas.map((a) => ({ id: a.id, name: a.name }));
  const itemOptions = open.map((i) => ({
    id: i.id,
    title: i.title,
    at: iso(i.dueAt ?? i.startAt),
  }));

  return (
    <Page {...header}>
      <Tabs active="suggestions" pending={waiting} unread={unread} />
      <CalendarSuggestions
        rows={fromCalendar.map(toCalendarCard)}
        areas={areaOptions}
      />
      {pending.length === 0 ? (
        fromCalendar.length ? null : (
          <EmptyState icon={Inbox} title="Inbox zero">
            Nothing waiting. New dates from your email and Google Calendar will
            appear here.
          </EmptyState>
        )
      ) : (
        <>
          {fromCalendar.length ? (
            <h2 className="mb-2 text-sm font-medium text-muted-foreground">
              From your email ({pending.length})
            </h2>
          ) : null}
          <div className="space-y-3">
            {byEmail(pending).map((group) =>
              group.length > 1 ? (
                <CandidateGroup
                  key={group[0]!.gmailMessageId}
                  cards={group.map(toCard)}
                  areas={areaOptions}
                  items={itemOptions}
                />
              ) : (
                <ul key={group[0]!.id}>
                  <CandidateCard
                    c={toCard(group[0]!)}
                    areas={areaOptions}
                    items={itemOptions}
                  />
                </ul>
              ),
            )}
          </div>
        </>
      )}
    </Page>
  );
}
