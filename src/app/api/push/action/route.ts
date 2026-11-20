import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { limitRequest } from "@/lib/rate-limit";
import { requireUser } from "@/server/auth";
import { NotFoundError, UnauthorizedError, ValidationError } from "@/server/errors";
import { setStatus, snoozeItem } from "@/server/services/items";

/**
 * "Mark done" / "Snooze to tomorrow" buttons on a notification. Called by the service worker
 * (public/sw.js) with the session cookie, so the usual session + allowlist check applies.
 */
const bodySchema = z.object({ itemId: z.uuid(), action: z.enum(["done", "snooze"]) });

export async function POST(request: NextRequest) {
  const limited = limitRequest(request, "push-action", 30);
  if (limited) return limited;
  try {
    await requireUser();
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "bad request" }, { status: 400 });
    const ctx = { now: new Date(), source: "manual" as const };
    const { itemId, action } = parsed.data;
    if (action === "done") await setStatus({ id: itemId, status: "done" }, ctx);
    else await snoozeItem({ id: itemId }, ctx);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof UnauthorizedError) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
    if (error instanceof NotFoundError) return NextResponse.json({ error: error.message }, { status: 404 });
    if (error instanceof ValidationError) return NextResponse.json({ error: error.message }, { status: 422 });
    console.error(error);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
