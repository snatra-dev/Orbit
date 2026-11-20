import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { limitRequest } from "@/lib/rate-limit";
import type { TelegramUpdate } from "@/server/integrations/telegram";
import { handleUpdate } from "@/server/services/telegram";

/**
 * Telegram calls this for every message/button tap sent to the bot. Authenticated by the
 * secret Telegram echoes in `X-Telegram-Bot-Api-Secret-Token` (set via setWebhook).
 * Always answers 200 for authenticated calls so Telegram doesn't retry forever.
 */
function authorised(request: NextRequest): boolean {
  const secret = env().TELEGRAM_WEBHOOK_SECRET;
  if (!secret) return false;
  const given = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(secret).digest();
  return timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  const limited = limitRequest(request, "telegram", 60);
  if (limited) return limited;
  if (!authorised(request)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  const update = (await request.json().catch(() => null)) as TelegramUpdate | null;
  if (update && typeof update.update_id === "number") {
    try {
      await handleUpdate(update, { now: new Date() });
    } catch (error) {
      console.error("Telegram update failed:", error);
    }
  }
  return NextResponse.json({ ok: true });
}
