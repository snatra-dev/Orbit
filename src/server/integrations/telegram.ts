import "server-only";
import { env } from "@/lib/env";

/**
 * Telegram Bot API over plain fetch (core.telegram.org/bots/api). The bot is the user's own,
 * made with @BotFather; Orbit only ever talks to the one chat that linked itself with a code.
 */

export type InlineButton = { text: string; callback_data: string };
export type TelegramUpdate = {
  update_id: number;
  message?: { message_id: number; chat: { id: number; type: string }; text?: string };
  callback_query?: {
    id: string;
    data?: string;
    message?: { message_id: number; chat: { id: number } };
  };
};

/** Raw call; tests install a fake on globalThis. */
export type TelegramCaller = (method: string, params: Record<string, unknown>) => Promise<unknown>;

export class TelegramError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
    this.name = "TelegramError";
  }
}

export function isTelegramConfigured(): boolean {
  return Boolean(env().TELEGRAM_BOT_TOKEN);
}

const realCaller: TelegramCaller = async (method, params) => {
  const token = env().TELEGRAM_BOT_TOKEN;
  if (!token) throw new TelegramError(0, "TELEGRAM_BOT_TOKEN is not set");
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(params),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: unknown; description?: string; error_code?: number };
  if (!json.ok) throw new TelegramError(json.error_code ?? res.status, json.description ?? `Telegram ${method} failed`);
  return json.result;
};

function call<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const fake = (globalThis as { __orbitTelegram?: TelegramCaller }).__orbitTelegram;
  return (fake ?? realCaller)(method, params) as Promise<T>;
}

export const telegram = {
  getMe: () => call<{ username: string }>("getMe"),
  sendMessage: (chatId: string, text: string, buttons?: InlineButton[][]) =>
    call<{ message_id: number }>("sendMessage", {
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}),
    }),
  answerCallback: (id: string, text: string) => call("answerCallbackQuery", { callback_query_id: id, text }),
  /** Replace the buttons under a message (e.g. with "✓ Done") or remove them. */
  editButtons: (chatId: string | number, messageId: number, buttons: InlineButton[][]) =>
    call("editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: buttons } }),
  /** Only works while no webhook is set (local development). */
  getUpdates: (offset?: number) =>
    call<TelegramUpdate[]>("getUpdates", { timeout: 0, allowed_updates: ["message", "callback_query"], ...(offset ? { offset } : {}) }),
  setWebhook: (url: string, secret: string) =>
    call("setWebhook", { url, secret_token: secret, allowed_updates: ["message", "callback_query"], drop_pending_updates: true }),
  deleteWebhook: () => call("deleteWebhook", {}),
  getWebhookInfo: () => call<{ url: string; last_error_message?: string; pending_update_count: number }>("getWebhookInfo"),
};

/** Telegram's HTML mode: escape the three special characters in user text. */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
