"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import type { Horizon } from "@/lib/horizon";
import {
  deleteItemAction,
  pinHorizonAction,
  restoreItemAction,
  setStatusAction,
  snoozeItemAction,
  type ActionResult,
} from "@/server/actions/items";
import type { ItemView } from "@/server/services/items";

/** Long enough to notice a mistake and reach the Undo button. */
const UNDO_MS = 8000;

type Item = Pick<ItemView, "id" | "title" | "status">;

function failed<T>(result: ActionResult<T>): result is { ok: false; error: string } {
  if (!result.ok) toast.error(result.error);
  return !result.ok;
}

/** Item mutations with toasts; complete and delete can be undone from the toast. */
export function useItemActions() {
  const [pending, startTransition] = useTransition();

  const complete = (item: Item, onError?: () => void) =>
    startTransition(async () => {
      const previous = item.status === "done" ? "todo" : item.status;
      const next = item.status === "done" ? "todo" : "done";
      if (failed(await setStatusAction(item.id, next))) {
        onError?.();
        return;
      }
      if (next === "todo") {
        toast(`Reopened “${item.title}”`);
        return;
      }
      toast.success(`Completed “${item.title}”`, {
        duration: UNDO_MS,
        action: {
          label: "Undo",
          onClick: async () => {
            failed(await setStatusAction(item.id, previous));
          },
        },
      });
    });

  const remove = (item: Item, onDone?: () => void) =>
    startTransition(async () => {
      if (failed(await deleteItemAction(item.id))) return;
      onDone?.();
      toast(`Deleted “${item.title}”`, {
        duration: UNDO_MS,
        action: {
          label: "Undo",
          onClick: async () => {
            if (!failed(await restoreItemAction(item.id))) toast.success("Restored");
          },
        },
      });
    });

  const pin = (item: Item, horizon: Horizon | null) =>
    startTransition(async () => {
      if (failed(await pinHorizonAction(item.id, horizon))) return;
      toast(horizon ? "Moved" : "Back to automatic");
    });

  /** Reminders pause until tomorrow; Undo restores the previous snooze. */
  const snooze = (item: Item & { snoozedUntil: string | null }) =>
    startTransition(async () => {
      if (failed(await snoozeItemAction(item.id))) return;
      toast(`Snoozed “${item.title}” until tomorrow`, {
        description: "No reminder for it today.",
        duration: UNDO_MS,
        action: {
          label: "Undo",
          onClick: async () => {
            failed(await snoozeItemAction(item.id, item.snoozedUntil));
          },
        },
      });
    });

  return { complete, remove, pin, snooze, pending };
}
