import { ItemSheetProvider } from "@/components/items/item-sheet";
import { MobileAdd } from "@/components/quick-add/mobile-add";
import { BottomNav } from "@/components/shell/bottom-nav";
import { CommandPaletteProvider } from "@/components/shell/command-palette";
import { Sidebar } from "@/components/shell/sidebar";
import { requireUserOrRedirect } from "@/server/auth";
import { listAreas } from "@/server/services/areas";

/** Everything in this group is private: the layout and every page call requireUser. */
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUserOrRedirect();
  const areas = await listAreas();
  const areaSummaries = areas.map(({ id, name, slug, color, icon }) => ({ id, name, slug, color, icon }));

  return (
    <ItemSheetProvider areas={areaSummaries}>
      <CommandPaletteProvider areas={areaSummaries}>
        <div className="flex min-h-dvh">
          <Sidebar user={user} areas={areas} />
          {/* Bottom padding keeps content clear of the phone nav bar and the add button. */}
          <main className="min-w-0 flex-1 pb-36 md:pb-0">{children}</main>
          <MobileAdd areas={areaSummaries} />
          <BottomNav />
        </div>
      </CommandPaletteProvider>
    </ItemSheetProvider>
  );
}
