import { format } from "date-fns";
import { Sparkles } from "lucide-react";
import type { Metadata } from "next";
import { EmptyState, Page } from "@/components/page";
import { inAppZone } from "@/lib/time";
import { requireUserOrRedirect } from "@/server/auth";

export const metadata: Metadata = { title: "Today" };

function greeting(hour: number) {
  if (hour < 5) return "Up late";
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

export default async function TodayPage() {
  const user = await requireUserOrRedirect();
  const now = inAppZone(new Date());
  const firstName = user.name.split(" ")[0] || "there";

  return (
    <Page
      title={`${greeting(now.getHours())}, ${firstName}`}
      subtitle={<span className="tabular">{format(now, "EEEE, d MMMM")}</span>}
    >
      <EmptyState icon={Sparkles} title="Nothing here yet">
        Tasks, deadlines and quick add arrive in the next phase. The foundation — sign-in,
        database and this shell — is in place.
      </EmptyState>
    </Page>
  );
}
