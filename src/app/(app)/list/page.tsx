import { ListTodo, SearchX } from "lucide-react";
import type { Metadata } from "next";
import { ItemGroup } from "@/components/items/item-row";
import { ListFilters } from "@/components/items/list-filters";
import { EmptyState, Page } from "@/components/page";
import { QuickAdd } from "@/components/quick-add/quick-add";
import { HORIZON_LABELS, HORIZONS } from "@/lib/horizon";
import { requireUserOrRedirect } from "@/server/auth";
import { listAreas } from "@/server/services/areas";
import { isOverdue, listItems, type ItemView } from "@/server/services/items";

export const metadata: Metadata = { title: "List" };

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

type Group = { key: string; title: string; items: ItemView[]; tone?: "overdue" };

function groupByHorizon(items: ItemView[], now: Date): Group[] {
  const overdue = items.filter((i) => isOverdue(i, now));
  const rest = items.filter((i) => !isOverdue(i, now));
  return [
    { key: "overdue", title: "Overdue", items: overdue, tone: "overdue" as const },
    ...HORIZONS.map((h) => ({
      key: h,
      title: HORIZON_LABELS[h],
      items: rest.filter((i) => i.horizon === h),
    })),
    { key: "none", title: "No date", items: rest.filter((i) => i.horizon === null) },
  ];
}

function groupByArea(items: ItemView[], areas: { id: string; name: string }[]): Group[] {
  return [
    ...areas.map((a) => ({ key: a.id, title: a.name, items: items.filter((i) => i.areaId === a.id) })),
    { key: "none", title: "No area", items: items.filter((i) => !i.areaId) },
  ];
}

export default async function ListPage({ searchParams }: PageProps<"/list">) {
  await requireUserOrRedirect();
  const params = await searchParams;
  const group = first(params.group) === "area" ? "area" : "horizon";
  const statusParam = first(params.status);
  const status = statusParam === "done" || statusParam === "all" ? statusParam : "open";
  const areaSlug = first(params.area) || undefined;
  const query = first(params.q) || undefined;

  const now = new Date();
  const [areas, items] = await Promise.all([
    listAreas(),
    listItems({ status, areaSlug, query }, { now }),
  ]);
  const area = areas.find((a) => a.slug === areaSlug);
  const groups = group === "area" ? groupByArea(items, areas) : groupByHorizon(items, now);
  const filtered = Boolean(query || areaSlug || status !== "open");

  return (
    <Page
      title={area ? area.name : "List"}
      subtitle={`${items.length} ${{ open: "open", done: "finished", all: "" }[status]} ${
        items.length === 1 ? "item" : "items"
      }`.replace(/\s+/g, " ")}
    >
      <div className="space-y-6">
        <QuickAdd areas={areas} />
        <ListFilters areas={areas} />
        {items.length === 0 ? (
          filtered ? (
            <EmptyState icon={SearchX} title="Nothing matches">
              Try another search or clear the filters.
            </EmptyState>
          ) : (
            <EmptyState icon={ListTodo} title="Your list is empty">
              Everything you add shows up here, grouped by when it&apos;s due.
            </EmptyState>
          )
        ) : (
          <div className="space-y-6">
            {groups.map((g) => (
              <ItemGroup key={g.key} title={g.title} items={g.items} tone={g.tone} />
            ))}
          </div>
        )}
      </div>
    </Page>
  );
}
