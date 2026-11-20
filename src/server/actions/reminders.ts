"use server";

import { revalidatePath } from "next/cache";
import type { ItemRemindersInput, ReminderSettingsInput } from "@/lib/validation/reminders";
import { requireUser } from "../auth";
import { NotFoundError, UnauthorizedError, ValidationError } from "../errors";
import * as devices from "../services/devices";
import * as reminders from "../services/reminders";
import { updateSettings } from "../services/settings";
import * as telegramService from "../services/telegram";
import type { ActionResult } from "./items";

/** Settings → Reminders / Notifications, and the sheet's Reminders section. Thin adapters. */
async function run<T>(fn: (ctx: { now: Date }) => Promise<T>, revalidate = true): Promise<ActionResult<T>> {
  try {
    await requireUser();
    const data = await fn({ now: new Date() });
    if (revalidate) revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError || error instanceof UnauthorizedError) {
      return { ok: false, error: error.message };
    }
    console.error(error);
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

export async function saveReminderSettingsAction(input: ReminderSettingsInput) {
  return run(async () => {
    await reminders.updateReminderSettings(input);
    return null;
  });
}

export async function sendTestNotificationAction() {
  return run(async () => {
    const result = await reminders.sendTestNotification();
    if (result.devices === 0) throw new ValidationError("No device has notifications switched on yet.");
    return result;
  }, false);
}

export async function savePushSubscriptionAction(subscription: unknown) {
  return run(async () => {
    await devices.saveSubscription(subscription);
    return null;
  });
}

export async function removeDeviceAction(input: { id?: string; endpoint?: string }) {
  return run(async () => {
    await devices.removeSubscription(input);
    return null;
  });
}

export async function getItemRemindersAction(id: string) {
  return run((ctx) => reminders.getItemReminders(id, ctx), false);
}

export async function setItemRemindersAction(input: ItemRemindersInput) {
  return run((ctx) => reminders.setItemReminders(input, ctx));
}

// Telegram (Phase 5b)

export async function startTelegramLinkAction() {
  return run((ctx) => telegramService.startLink(ctx), false);
}

/** Local development: look for the /start code without a webhook. */
export async function checkTelegramLinkAction() {
  return run((ctx) => telegramService.pollUpdates(ctx));
}

export async function unlinkTelegramAction() {
  return run(async () => {
    await telegramService.unlink();
    return null;
  });
}

export async function sendTestTelegramAction() {
  return run(async () => {
    await reminders.sendTestTelegram();
    return null;
  }, false);
}

export async function setTelegramChannelAction(on: boolean) {
  return run(async () => {
    await updateSettings({ channelTelegram: on });
    return null;
  });
}

export async function registerTelegramWebhookAction() {
  return run(async () => {
    await telegramService.registerWebhook();
    return null;
  }, false);
}
