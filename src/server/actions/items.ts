"use server";

import { revalidatePath } from "next/cache";
import type { Horizon } from "@/lib/horizon";
import { itemFormSchema, type ItemFormInput } from "@/lib/validation/items";
import { requireUser } from "../auth";
import { NotFoundError, UnauthorizedError, ValidationError } from "../errors";
import type { ServiceContext } from "../services/context";
import * as itemsService from "../services/items";
import * as seriesService from "../services/series";
import * as subtasksService from "../services/subtasks";

/**
 * Server actions for items: thin adapters. Each one re-checks the session + allowlist,
 * calls the service, refreshes the pages and returns a plain result the UI can toast.
 */
export type ActionResult<T = null> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(
  fn: (ctx: ServiceContext) => Promise<T>,
  { revalidate = true }: { revalidate?: boolean } = {},
): Promise<ActionResult<T>> {
  try {
    await requireUser();
    const data = await fn({ now: new Date(), source: "manual" });
    if (revalidate) revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (error) {
    if (
      error instanceof ValidationError ||
      error instanceof NotFoundError ||
      error instanceof UnauthorizedError
    ) {
      return { ok: false, error: error.message };
    }
    console.error(error);
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

type ItemSummary = { id: string; title: string };
const summary = (item: ItemSummary): ItemSummary => ({ id: item.id, title: item.title });

export async function quickAddAction(text: string) {
  return run(async (ctx) => summary(await itemsService.quickAdd(text, ctx)));
}

export async function saveItemAction(form: ItemFormInput) {
  return run(async (ctx) => {
    const parsed = itemFormSchema.safeParse(form);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues[0]?.message ?? "Check the form");
    }
    return summary(await seriesService.saveItem(parsed.data, ctx));
  });
}

export async function setStatusAction(id: string, status: itemsService.ItemRow["status"]) {
  return run(async (ctx) => summary(await itemsService.setStatus({ id, status }, ctx)));
}

export async function pinHorizonAction(id: string, horizon: Horizon | null) {
  return run(async (ctx) => summary(await itemsService.pinHorizon({ id, horizon }, ctx)));
}

export async function deleteItemAction(id: string) {
  return run(async (ctx) => itemsService.deleteItem(id, ctx));
}

export async function restoreItemAction(id: string) {
  return run(async (ctx) => summary(await itemsService.restoreItem(id, ctx)));
}

/** Full item for the sheet (deep link `?item=<id>`, command palette). Read-only. */
export async function getItemAction(id: string) {
  return run((ctx) => itemsService.getItem(id, ctx), { revalidate: false });
}

/** Command-palette search: open items whose title or notes match. Read-only. */
export async function searchItemsAction(query: string) {
  return run(
    (ctx) => itemsService.searchItems(query, ctx),
    { revalidate: false },
  );
}

export async function stopRepeatingAction(id: string) {
  return run((ctx) => seriesService.stopRepeating(id, ctx));
}

export async function addSubtaskAction(itemId: string, title: string) {
  return run((ctx) => subtasksService.addSubtask({ itemId, title }, ctx));
}

export async function updateSubtaskAction(id: string, patch: { title?: string; done?: boolean }) {
  return run((ctx) => subtasksService.updateSubtask({ id, ...patch }, ctx));
}

export async function deleteSubtaskAction(id: string) {
  return run((ctx) => subtasksService.deleteSubtask(id, ctx));
}

export async function moveSubtaskAction(id: string, direction: "up" | "down") {
  return run((ctx) => subtasksService.moveSubtask({ id, direction }, ctx));
}

/** Snooze reminders until tomorrow (default) or a date; `null` un-snoozes (undo). */
export async function snoozeItemAction(id: string, until?: string | null) {
  return run(async (ctx) => summary(await itemsService.snoozeItem({ id, until }, ctx)));
}
