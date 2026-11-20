import "server-only";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db";
import { ValidationError } from "../errors";

/** Devices that receive push notifications (one browser = one subscription). */

const { pushSubscriptions } = schema;

export const subscriptionSchema = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(2000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
  userAgent: z.string().max(500).optional(),
});

/** "Chrome on Android", "Edge on Windows"… from the user agent. */
export function labelFromUserAgent(ua: string | undefined): string {
  if (!ua) return "This device";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Browser";
  const os = /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad/.test(ua)
      ? "iPhone"
      : /Windows/.test(ua)
        ? "Windows"
        : /Mac OS X/.test(ua)
          ? "Mac"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  return os ? `${browser} on ${os}` : browser;
}

export async function saveSubscription(input: unknown) {
  const parsed = subscriptionSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError("That notification subscription isn't valid");
  const { endpoint, keys, userAgent } = parsed.data;
  const values = {
    p256dh: keys.p256dh,
    auth: keys.auth,
    userAgent: userAgent ?? null,
    deviceLabel: labelFromUserAgent(userAgent),
    failureCount: 0,
  };
  await db()
    .insert(schema.pushSubscriptions)
    .values({ endpoint, ...values })
    .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: values });
}

export async function removeSubscription(where: { id?: string; endpoint?: string }) {
  if (where.id) await db().delete(pushSubscriptions).where(eq(pushSubscriptions.id, where.id));
  else if (where.endpoint) await db().delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, where.endpoint));
}

export async function listDevices() {
  return db()
    .select({
      id: pushSubscriptions.id,
      endpoint: pushSubscriptions.endpoint,
      label: pushSubscriptions.deviceLabel,
      lastSuccessAt: pushSubscriptions.lastSuccessAt,
      failureCount: pushSubscriptions.failureCount,
      createdAt: pushSubscriptions.createdAt,
    })
    .from(pushSubscriptions)
    .orderBy(desc(pushSubscriptions.createdAt));
}
