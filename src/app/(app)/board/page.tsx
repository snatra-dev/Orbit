import { Kanban } from "lucide-react";
import type { Metadata } from "next";
import { EmptyState, Page } from "@/components/page";
import { requireUserOrRedirect } from "@/server/auth";

export const metadata: Metadata = { title: "Board" };

export default async function BoardPage() {
  await requireUserOrRedirect();
  return (
    <Page title="Board" subtitle="Drag items between horizons or statuses">
      <EmptyState icon={Kanban} title="No columns yet">
        The board view is built in Phase 2.
      </EmptyState>
    </Page>
  );
}
