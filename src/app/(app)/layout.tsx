import { ItemSheetProvider } from "@/components/items/item-sheet";
import { MobileAdd } from "@/components/quick-add/mobile-add";
import { BottomNav } from "@/components/shell/bottom-nav";
import { CommandPaletteProvider } from "@/components/shell/command-palette";
import { ReconnectBanner } from "@/components/shell/reconnect-banner";
import { Sidebar } from "@/components/shell/sidebar";
import { requireUserOrRedirect } from "@/server/auth";
import { listAreas } from "@/server/services/areas";
import { countCalendarSuggestions } from "@/server/services/calendar-suggestions";
import { countPending } from "@/server/services/candidates";
import { getConnection } from "@/server/services/google";

/** Everything in this group is private: the layout and every page call requireUser. */
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUserOrRedirect();
  const [areas, calendar, gmail, inboxCount] = await Promise.all([
    listAreas(),
    getConnection("calendar"),
    getConnection("gmail"),
    Promise.all([countPending(), countCalendarSuggestions()]).then(([a, b]) => a + b),
  ]);
  const areaSummaries = areas.map(({ id, name, slug, color, icon }) => ({ id, name, slug, color, icon }));

  return (
    <ItemSheetProvider areas={areaSummaries}>
      <CommandPaletteProvider areas={areaSummaries}>
        <div className="flex min-h-dvh">
          <Sidebar user={user} areas={areas} inboxCount={inboxCount} />
          {/* Bottom padding keeps content clear of the phone nav bar and the add button. */}
          <main className="min-w-0 flex-1 pb-36 md:pb-0">
            {calendar?.status === "needs_reconnect" ? <ReconnectBanner email={calendar.googleEmail} /> : null}
            {gmail?.status === "needs_reconnect" ? <ReconnectBanner email={gmail.googleEmail} purpose="gmail" /> : null}
            {children}
          </main>
          <MobileAdd areas={areaSummaries} />
          <BottomNav inboxCount={inboxCount} />
        </div>
      </CommandPaletteProvider>
    </ItemSheetProvider>
  );
}
