import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { limitRequest } from "@/lib/rate-limit";
import { runTick } from "@/server/services/tick";

/**
 * Scheduler entry point. Supabase pg_cron POSTs here every 15 minutes; Vercel's daily cron
 * GETs it as a backup. Both send `Authorization: Bearer <CRON_SECRET>`. Safe to call any
 * number of times: every job inside is idempotent.
 */
export const maxDuration = 60;

function authorised(request: NextRequest): boolean {
  const secret = env().CRON_SECRET;
  if (!secret) return false;
  const given = request.headers.get("authorization") ?? "";
  // Hash both so lengths match for the constant-time compare.
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(`Bearer ${secret}`).digest();
  return timingSafeEqual(a, b);
}

async function handle(request: NextRequest) {
  // The schedulers call it every 15 min; anything far above that is someone guessing the secret.
  const limited = limitRequest(request, "tick", 20);
  if (limited) return limited;
  if (!env().CRON_SECRET) {
    return NextResponse.json({ error: "CRON_SECRET is not set" }, { status: 503 });
  }
  if (!authorised(request)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  const summary = await runTick({ now: new Date() });
  return NextResponse.json(summary, { headers: { "cache-control": "no-store" } });
}

export const GET = handle;
export const POST = handle;
