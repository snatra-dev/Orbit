"use client";

import { Plus } from "lucide-react";
import { useState } from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { AreaSummary } from "@/server/services/items";
import { QuickAdd } from "./quick-add";

/** Phone-only floating add button, sitting above the bottom nav; opens quick add. */
export function MobileAdd({ areas }: { areas: AreaSummary[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label="Add an item"
        onClick={() => setOpen(true)}
        className="fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 flex size-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-glow transition-transform active:scale-95 md:hidden"
      >
        <Plus className="size-6" aria-hidden />
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="gap-3 rounded-t-2xl pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <SheetHeader className="pb-0">
            <SheetTitle>Add</SheetTitle>
            <SheetDescription>
              Type naturally: “Quiz fri 9am #academics p1”, “Lab every mon 2-4pm”.
            </SheetDescription>
          </SheetHeader>
          <div className="px-4">
            <QuickAdd areas={areas} autoFocus onAdded={() => setOpen(false)} />
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
