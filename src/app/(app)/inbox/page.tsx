import { Inbox, MailX } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { CandidateCard, type CandidateCardData } from "@/components/inbox/candidate-card";
import { ScanButton } from "@/components/inbox/scan-button";
import { EmptyState, Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { requireUserOrRedirect } from "@/server/auth";
import { listAreas } from "@/server/services/areas";
import { listCandidates, type CandidateView } from "@/server/services/candidates";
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
    duplicateOf: c.duplicateOf ? { id: c.duplicateOf.id, title: c.duplicateOf.title, at: iso(c.duplicateOf.dueAt ?? c.duplicateOf.startAt) } : null,
  };
}

const lastScan = (d: Date | null | undefined) =>
  d
    ? `Last scan ${new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(d)}`
    : "Not scanned yet";

/** Review inbox: dates found in Gmail. Nothing reaches the tracker until it's approved here. */
export default async function InboxPage() {
  await requireUserOrRedirect();
  const now = new Date();
  const gmail = await getConnection("gmail");
  const pending = await listCandidates("pending");
  const areas = await listAreas();
  const open = await listItems({ status: "open" }, { now });

  const areaOptions = areas.map((a) => ({ id: a.id, name: a.name }));
  const itemOptions = open.map((i) => ({ id: i.id, title: i.title, at: iso(i.dueAt ?? i.startAt) }));

  return (
    <Page
      title="Review inbox"
      subtitle={gmail ? `Dates found in ${gmail.googleEmail}'s email · ${lastScan(gmail.lastSyncAt)}` : "Dates found in your email, waiting for your approval"}
      actions={gmail ? <ScanButton /> : null}
    >
      {!gmail ? (
        <EmptyState icon={MailX} title="Gmail isn't connected">
          <span className="block">Connect Gmail and Orbit will look for deadlines and events in new mail and list them here for you to check.</span>
          <Button asChild className="mt-4">
            <Link href="/settings#gmail">Connect Gmail in Settings</Link>
          </Button>
        </EmptyState>
      ) : pending.length === 0 ? (
        <EmptyState icon={Inbox} title="Inbox zero">
          Nothing waiting. New dates from your email will appear here after the next scan.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {pending.map((c) => (
            <CandidateCard key={c.id} c={toCard(c)} areas={areaOptions} items={itemOptions} />
          ))}
        </ul>
      )}
    </Page>
  );
}
