"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "../auth";
import { NotFoundError, UnauthorizedError, ValidationError } from "../errors";
import * as tokens from "../services/api-tokens";
import { disconnectApp } from "../services/connected-apps";
import type { ActionResult } from "./items";

/** Settings → Claude: personal access tokens and connected OAuth apps. Thin adapters. */
async function run<T>(fn: (userId: string) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const user = await requireUser();
    const data = await fn(user.id);
    revalidatePath("/settings");
    return { ok: true, data };
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError || error instanceof UnauthorizedError) {
      return { ok: false, error: error.message };
    }
    console.error(error);
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

/** The token is returned once, here; only its hash is stored. */
export async function createApiTokenAction(name: string) {
  return run(async () => {
    const created = await tokens.createApiToken({ name });
    return { id: created.id, name: created.name, token: created.token };
  });
}

export async function revokeApiTokenAction(id: string) {
  return run(async () => {
    await tokens.revokeApiToken(id);
    return null;
  });
}

/** Withdraws an app's consent: its refresh tokens stop working; it must ask again. */
export async function disconnectOAuthAppAction(consentId: string) {
  return run(async (userId) => {
    await disconnectApp(consentId, userId);
    return null;
  });
}
