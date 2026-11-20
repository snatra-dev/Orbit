import "server-only";
import { randomInt } from "node:crypto";
import { z } from "zod";
import { APP_NAME } from "@/lib/config";
import { env } from "@/lib/env";
import { ValidationError } from "../errors";
import { escapeHtml, isTelegramConfigured, telegram, type InlineButton, type TelegramUpdate } from "../integrations/telegram";
import { setStatus, snoozeItem } from "./items";
import { getSettings, updateSettings } from "./settings";

/**
 * Optional Telegram channel. Linking: Settings shows a short code; the user sends
 * `/start CODE` to their bot; the webhook (deployed) or a "check now" poll (local) matches
 * it and stores that chat. From then on only that chat is listened to.
 */

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I
const CODE_TTL_MS = 15 * 60_000;

export function telegramNotConfiguredMessage() {
  return "Telegram isn't set up yet: add TELEGRAM_BOT_TOKEN to .env.local (docs/SETUP.md → Phase 5b).";
}

let botUsername: string | null = null;
async function username(): Promise<string> {
  botUsername ??= (await telegram.getMe()).username;
  return botUsername;
}

export async function startLink(ctx: { now: Date }) {
  if (!isTelegramConfigured()) throw new ValidationError(telegramNotConfiguredMessage());
  const code = Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
  await updateSettings({ telegramLinkCode: code, telegramLinkExpiresAt: new Date(ctx.now.getTime() + CODE_TTL_MS) });
  const bot = await username();
  return { code, bot, link: `https://t.me/${bot}?start=${code}` };
}

/** `/start CODE` from some chat: link it if the code is right and fresh. */
async function completeLink(chatId: number, code: string, ctx: { now: Date }): Promise<boolean> {
  const settings = await getSettings();
  const valid =
    settings.telegramLinkCode !== null &&
    settings.telegramLinkCode === code.trim().toUpperCase() &&
    settings.telegramLinkExpiresAt !== null &&
    settings.telegramLinkExpiresAt > ctx.now;
  if (!valid) return false;
  await updateSettings({
    telegramChatId: String(chatId),
    telegramLinkCode: null,
    telegramLinkExpiresAt: null,
    channelTelegram: true,
  });
  await telegram.sendMessage(
    String(chatId),
    `✅ Linked to ${escapeHtml(APP_NAME)}. Your daily reminder will arrive here too. You can turn this off in Settings.`,
  );
  return true;
}

const callbackSchema = z.string().regex(/^(done|snooze):[0-9a-f-]{36}$/);

/** One update from Telegram (webhook or poll). Never throws for bad input. */
export async function handleUpdate(update: TelegramUpdate, ctx: { now: Date }): Promise<"linked" | "action" | "ignored"> {
  const settings = await getSettings();
  const linkedChat = settings.telegramChatId;

  const text = update.message?.text?.trim() ?? "";
  const start = /^\/start(?:@\w+)?\s+([A-Za-z0-9]{6})$/.exec(text);
  if (update.message && start) {
    return (await completeLink(update.message.chat.id, start[1]!, ctx)) ? "linked" : "ignored";
  }

  const cb = update.callback_query;
  if (cb && cb.message && String(cb.message.chat.id) === linkedChat && callbackSchema.safeParse(cb.data).success) {
    const [action, itemId] = cb.data!.split(":") as ["done" | "snooze", string];
    const serviceCtx = { now: ctx.now, source: "manual" as const };
    let reply: string;
    let label: string;
    try {
      if (action === "done") {
        await setStatus({ id: itemId, status: "done" }, serviceCtx);
        reply = "Marked done";
        label = "✓ Done";
      } else {
        await snoozeItem({ id: itemId }, serviceCtx);
        reply = "Snoozed until tomorrow";
        label = "💤 Snoozed until tomorrow";
      }
    } catch (error) {
      reply = error instanceof Error ? error.message : "That didn't work";
      label = "";
    }
    await telegram.answerCallback(cb.id, reply);
    if (label) await telegram.editButtons(cb.message.chat.id, cb.message.message_id, [[{ text: label, callback_data: "noop" }]]);
    return "action";
  }
  return "ignored";
}

let pollOffset: number | undefined;
/** Local development (no webhook): fetch pending updates and handle them. */
export async function pollUpdates(ctx: { now: Date }) {
  if (!isTelegramConfigured()) throw new ValidationError(telegramNotConfiguredMessage());
  const updates = await telegram.getUpdates(pollOffset);
  let linked = false;
  for (const u of updates) {
    pollOffset = u.update_id + 1;
    if ((await handleUpdate(u, ctx)) === "linked") linked = true;
  }
  return { linked, handled: updates.length };
}

export async function unlink() {
  await updateSettings({ telegramChatId: null, telegramLinkCode: null, telegramLinkExpiresAt: null, channelTelegram: false });
}

/** Points the bot at /api/telegram/webhook. Needs the deployed https address. */
export async function registerWebhook() {
  const e = env();
  if (!isTelegramConfigured()) throw new ValidationError(telegramNotConfiguredMessage());
  if (!e.TELEGRAM_WEBHOOK_SECRET) throw new ValidationError("Add TELEGRAM_WEBHOOK_SECRET to the environment first.");
  if (!e.BETTER_AUTH_URL.startsWith("https://")) {
    throw new ValidationError("Telegram can only call an https address. Use “Check for my code” locally; set the webhook after deploying.");
  }
  await telegram.setWebhook(`${e.BETTER_AUTH_URL.replace(/\/$/, "")}/api/telegram/webhook`, e.TELEGRAM_WEBHOOK_SECRET);
}

/** Sends to the linked chat. Returns false (never throws) when it couldn't. */
export async function sendTelegram(text: string, buttons?: InlineButton[][]): Promise<boolean> {
  try {
    if (!isTelegramConfigured() && !(globalThis as { __orbitTelegram?: unknown }).__orbitTelegram) return false;
    const chat = (await getSettings()).telegramChatId;
    if (!chat) return false;
    await telegram.sendMessage(chat, text, buttons);
    return true;
  } catch (error) {
    console.error("Telegram send failed:", error);
    return false;
  }
}

/** Buttons under a single-item reminder. */
export function itemButtons(itemId: string): InlineButton[][] {
  return [
    [
      { text: "Mark done", callback_data: `done:${itemId}` },
      { text: "Snooze to tomorrow", callback_data: `snooze:${itemId}` },
    ],
  ];
}
