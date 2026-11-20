import "server-only";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "../db";
import { isPushConfigured, pushSender, type PushPayload } from "../integrations/push";

/**
 * Sends a notification to every subscribed device. Dead subscriptions (404/410) are removed;
 * other failures are counted. Never throws.
 */

const { pushSubscriptions } = schema;
export type DeliveryResult = { devices: number; delivered: number; failed: number; removed: number };

export async function sendPushToAll(payload: PushPayload): Promise<DeliveryResult> {
  const result: DeliveryResult = { devices: 0, delivered: 0, failed: 0, removed: 0 };
  if (!isPushConfigured() && !(globalThis as { __orbitPushSender?: unknown }).__orbitPushSender) return result;
  const subs = await db().select().from(pushSubscriptions);
  result.devices = subs.length;
  const send = pushSender();
  await Promise.all(
    subs.map(async (sub) => {
      let status: number;
      try {
        status = await send(sub, payload);
      } catch (error) {
        console.error("Push send failed:", error);
        status = 0;
      }
      if (status >= 200 && status < 300) {
        result.delivered++;
        await db()
          .update(pushSubscriptions)
          .set({ lastSuccessAt: new Date(), failureCount: 0 })
          .where(eq(pushSubscriptions.id, sub.id));
      } else if (status === 404 || status === 410) {
        result.removed++;
        await db().delete(pushSubscriptions).where(eq(pushSubscriptions.id, sub.id));
      } else {
        result.failed++;
        await db()
          .update(pushSubscriptions)
          .set({ failureCount: sql`${pushSubscriptions.failureCount} + 1` })
          .where(eq(pushSubscriptions.id, sub.id));
      }
    }),
  );
  return result;
}

/** Best-effort alert (e.g. Google access broke) on every channel that's on. */
export async function notifyAll(payload: PushPayload): Promise<void> {
  try {
    await sendPushToAll(payload);
    // Imported lazily: telegram → items → calendar sync → google → this file.
    const { sendTelegram } = await import("./telegram");
    const { getSettings } = await import("./settings");
    if (!(await getSettings()).channelTelegram) return;
    const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    await sendTelegram(`<b>${esc(payload.title)}</b>\n${esc(payload.body)}`);
  } catch (error) {
    console.error("Notification failed:", error);
  }
}
