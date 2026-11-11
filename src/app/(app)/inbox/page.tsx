import { Inbox } from "lucide-react";
import type { Metadata } from "next";
import { EmptyState, Page } from "@/components/page";
import { requireUserOrRedirect } from "@/server/auth";

export const metadata: Metadata = { title: "Inbox" };

export default async function InboxPage() {
  await requireUserOrRedirect();
  return (
    <Page title="Review inbox" subtitle="Dates found in your email, waiting for your approval">
      <EmptyState icon={Inbox} title="Inbox zero">
        Gmail extraction is built in Phase 7.
      </EmptyState>
    </Page>
  );
}
