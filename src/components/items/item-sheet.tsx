"use client";

import { useSearchParams } from "next/navigation";
import {
  createContext,
  Suspense,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { getItemAction } from "@/server/actions/items";
import type { AreaSummary, ItemView } from "@/server/services/items";
import { ItemForm } from "./item-form";

type SheetContextValue = {
  open: (item: ItemView) => void;
  /** Loads the item first (palette, deep links). */
  openById: (id: string) => void;
};
const SheetContext = createContext<SheetContextValue | null>(null);

export function useItemSheet(): SheetContextValue {
  const value = use(SheetContext);
  if (!value) throw new Error("useItemSheet must be used inside ItemSheetProvider");
  return value;
}

/** Writes or clears `?item=<id>` without a navigation, so the open sheet has a shareable URL. */
function syncUrl(id: string | null) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("item", id);
  else url.searchParams.delete("item");
  // `null` state is what Next expects: it then syncs the URL into its router (useSearchParams).
  window.history.replaceState(null, "", url);
}

/**
 * Hosts the one edit sheet for the whole app; any row can open it. The open item is
 * mirrored in the URL (`?item=<id>`), and opening such a URL opens the sheet.
 */
export function ItemSheetProvider({ areas, children }: { areas: AreaSummary[]; children: ReactNode }) {
  const [item, setItem] = useState<ItemView | null>(null);
  const [open, setOpen] = useState(false);
  const currentId = useRef<string | null>(null);

  const show = useCallback((next: ItemView) => {
    currentId.current = next.id;
    setItem(next);
    setOpen(true);
    syncUrl(next.id);
  }, []);

  const openById = useCallback(
    async (id: string) => {
      currentId.current = id;
      const result = await getItemAction(id);
      if (!result.ok) {
        toast.error(result.error);
        currentId.current = null;
        syncUrl(null);
        return;
      }
      show(result.data);
    },
    [show],
  );

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      currentId.current = null;
      syncUrl(null);
    }
  };

  return (
    <SheetContext value={{ open: show, openById: (id) => void openById(id) }}>
      {children}
      <Suspense fallback={null}>
        <DeepLink currentId={currentId} openById={openById} />
      </Suspense>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent className="w-full gap-0 sm:max-w-md">
          {item ? (
            // Keyed so the form resets whenever a different item (or a fresh copy) opens.
            <ItemForm
              key={`${item.id}:${item.updatedAt.getTime()}`}
              item={item}
              areas={areas}
              onClose={() => onOpenChange(false)}
            />
          ) : null}
        </SheetContent>
      </Sheet>
    </SheetContext>
  );
}

/** Opens the sheet when the URL carries `?item=<id>` (a pasted link, the palette, a notification). */
function DeepLink({
  currentId,
  openById,
}: {
  currentId: React.RefObject<string | null>;
  openById: (id: string) => Promise<void>;
}) {
  const id = useSearchParams().get("item");
  const [, startTransition] = useTransition();
  useEffect(() => {
    if (id && id !== currentId.current) startTransition(() => openById(id));
  }, [id, currentId, openById]);
  return null;
}
