import { format } from "date-fns";
import { CheckCircle2, Sparkles } from "lucide-react";
import type { Metadata } from "next";
import { ItemGroup } from "@/components/items/item-row";
import { Countdowns } from "@/components/items/countdowns";
import { EmptyState, Page } from "@/components/page";
import { QuickAdd } from "@/components/quick-add/quick-add";
import { inAppZone } from "@/lib/time";
import { requireUserOrRedirect } from "@/server/auth";
import { listAreas } from "@/server/services/areas";
import { getDashboard } from "@/server/services/items";

export const metadata: Metadata = { title: "Today" };

function greeting(hour: number) {
  if (hour < 5) return "Up late";
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export default async function TodayPage() {
  const user = await requireUserOrRedirect();
  const now = new Date();
  const local = inAppZone(now);
  const firstName = user.name.split(" ")[0] || "there";
  const [dashboard, areas] = await Promise.all([getDashboard({ now }), listAreas()]);
  const empty =
    dashboard.overdue.length + dashboard.today.length + dashboard.week.length === 0;

  return (
    <Page
      title={`${greeting(local.getHours())}, ${firstName}`}
      subtitle={
        <span className="tabular">
          {format(local, "EEEE, d MMMM")}
          {dashboard.doneToday > 0 ? ` · ${dashboard.doneToday} done today` : ""}
        </span>
      }
    >
      <div className="space-y-8">
        <QuickAdd areas={areas} />

        <Countdowns items={dashboard.countdowns} />

        {empty ? (
          <EmptyState
            icon={dashboard.doneToday > 0 ? CheckCircle2 : Sparkles}
            title={dashboard.doneToday > 0 ? "All clear for the week" : "Nothing due this week"}
          >
            Add something above — try “Lab record due monday #academics”.
          </EmptyState>
        ) : (
          <div className="space-y-6">
            <ItemGroup title="Overdue" tone="overdue" items={dashboard.overdue} />
            <ItemGroup title="Today" items={dashboard.today} empty="Nothing else due today." />
            <ItemGroup title="Next 7 days" items={dashboard.week} />
          </div>
        )}
      </div>
    </Page>
  );
}
