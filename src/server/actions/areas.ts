"use server";

import { revalidatePath } from "next/cache";
import type { CreateAreaInput, UpdateAreaInput } from "@/lib/areas";
import { requireUser } from "../auth";
import { NotFoundError, UnauthorizedError, ValidationError } from "../errors";
import * as areasService from "../services/areas";
import type { ServiceContext } from "../services/context";
import type { ActionResult } from "./items";

/** Settings → Areas. Thin adapters over services/areas.ts, same shape as the item actions. */
async function run<T>(fn: (ctx: ServiceContext) => Promise<T>): Promise<ActionResult<T>> {
  try {
    await requireUser();
    const data = await fn({ now: new Date(), source: "manual" });
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError || error instanceof UnauthorizedError) {
      return { ok: false, error: error.message };
    }
    console.error(error);
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

// The UI refreshes from the server; it only needs to know the call worked.
const done = (_result: unknown) => null;

export async function createAreaAction(input: CreateAreaInput) {
  return run(async (ctx) => (await areasService.createArea(input, ctx)).id);
}

export async function updateAreaAction(input: UpdateAreaInput) {
  return run(async (ctx) => done(await areasService.updateArea(input, ctx)));
}

export async function moveAreaAction(id: string, direction: "up" | "down") {
  return run(async (ctx) => done(await areasService.moveArea({ id, direction }, ctx)));
}

export async function archiveAreaAction(id: string) {
  return run(async (ctx) => done(await areasService.archiveArea(id, ctx)));
}

export async function restoreAreaAction(id: string) {
  return run(async (ctx) => done(await areasService.restoreArea(id, ctx)));
}
