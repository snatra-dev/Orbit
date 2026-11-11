import { CalendarDays } from "lucide-react";
import type { Metadata } from "next";
import { EmptyState, Page } from "@/components/page";
import { requireUserOrRedirect } from "@/server/auth";

export const metadata: Metadata = { title: "Calendar" };

export default async function CalendarPage() {
  await requireUserOrRedirect();
  return (
    <Page title="Calendar" subtitle="Month and week">
      <EmptyState icon={CalendarDays} title="Nothing scheduled">
        The calendar view is built in Phase 3.
      </EmptyState>
    </Page>
  );
}
