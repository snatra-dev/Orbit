import { ListTodo } from "lucide-react";
import type { Metadata } from "next";
import { EmptyState, Page } from "@/components/page";
import { requireUserOrRedirect } from "@/server/auth";

export const metadata: Metadata = { title: "List" };

export default async function ListPage() {
  await requireUserOrRedirect();
  return (
    <Page title="List" subtitle="Everything, grouped by horizon or area">
      <EmptyState icon={ListTodo} title="No items yet">
        The list view is built in Phase 2.
      </EmptyState>
    </Page>
  );
}
