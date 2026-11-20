import "server-only";
import webpush from "web-push";
import { env } from "@/lib/env";

/**
 * Web Push (VAPID) via `web-push` 3.6 (4.0 is ESM-only and two weeks old as of Phase 5).
 * The browser's push service (FCM for Chrome, Mozilla's for Firefox…) relays the message to
 * the service worker, which shows it (public/sw.js).
 */

export type PushPayload = {
  title: string;
  body: string;
  /** Same tag replaces an older notification instead of stacking. */
  tag: string;
  /** Opened on tap. */
  url: string;
  /** Set when the notification is about one item: enables "Mark done" / "Snooze". */
  itemId?: string;
};

export type PushTarget = { endpoint: string; p256dh: string; auth: string };
/** HTTP status from the push service (201 = accepted; 404/410 = subscription gone). */
export type PushSender = (target: PushTarget, payload: PushPayload) => Promise<number>;

export function isPushConfigured(): boolean {
  const e = env();
  return Boolean(e.NEXT_PUBLIC_VAPID_PUBLIC_KEY && e.VAPID_PRIVATE_KEY && e.VAPID_SUBJECT);
}

const realSender: PushSender = async (target, payload) => {
  const e = env();
  try {
    const res = await webpush.sendNotification(
      { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
      JSON.stringify(payload),
      {
        vapidDetails: { subject: e.VAPID_SUBJECT!, publicKey: e.NEXT_PUBLIC_VAPID_PUBLIC_KEY!, privateKey: e.VAPID_PRIVATE_KEY! },
        TTL: 12 * 60 * 60, // a phone that's off for the morning still gets it later in the day
        urgency: "high",
      },
    );
    return res.statusCode;
  } catch (error) {
    if (error instanceof webpush.WebPushError) return error.statusCode;
    throw error;
  }
};

/** Tests install a fake on globalThis. */
export function pushSender(): PushSender {
  return (globalThis as { __orbitPushSender?: PushSender }).__orbitPushSender ?? realSender;
}
