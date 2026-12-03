import "server-only";
import { and, eq, isNotNull } from "drizzle-orm";
import { APP_NAME } from "@/lib/config";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { env } from "@/lib/env";
import { db, schema } from "../db";
import { ValidationError } from "../errors";
import {
  GoogleAuthRevokedError,
  refreshAccessToken,
  restCalendarClient,
  restGmailClient,
  revokeToken,
  type CalendarClient,
  type GmailClient,
  type OAuthClient,
} from "../integrations/google";
import { notifyAll } from "./notify";

/**
 * Google connections (Calendar now, Gmail in Phase 7): one row per purpose, refresh token
 * encrypted at rest, access tokens cached in memory only. A refused refresh token marks the
 * connection `needs_reconnect`, which the app shows as a banner.
 */

const { googleConnections, items } = schema;
export type GooglePurpose = "calendar" | "gmail";
export type Connection = typeof googleConnections.$inferSelect;
export type ConnectionView = Pick<
  Connection,
  "purpose" | "googleEmail" | "status" | "calendarId" | "calendarName" | "lastSyncAt" | "lastError"
>;

export const GOOGLE_NOT_CONFIGURED =
  "Google integration isn't set up yet: add GOOGLE_INTEGRATION_CLIENT_ID, GOOGLE_INTEGRATION_CLIENT_SECRET and ENCRYPTION_KEY to .env.local (docs/GOOGLE_SETUP.md).";

export function isGoogleConfigured(): boolean {
  const e = env();
  return Boolean(e.GOOGLE_INTEGRATION_CLIENT_ID && e.GOOGLE_INTEGRATION_CLIENT_SECRET && e.ENCRYPTION_KEY);
}

/** Gmail has its own Personal-mode client when its mailbox belongs to a different account. */
export function hasSeparateGmailClient(): boolean {
  const e = env();
  return Boolean(e.GOOGLE_GMAIL_CLIENT_ID && e.GOOGLE_GMAIL_CLIENT_SECRET);
}

function config(purpose: GooglePurpose = "calendar") {
  const e = env();
  if (!e.GOOGLE_INTEGRATION_CLIENT_ID || !e.GOOGLE_INTEGRATION_CLIENT_SECRET || !e.ENCRYPTION_KEY) {
    throw new ValidationError(GOOGLE_NOT_CONFIGURED);
  }
  const ownGmail = purpose === "gmail" && hasSeparateGmailClient();
  return {
    clientId: ownGmail ? e.GOOGLE_GMAIL_CLIENT_ID! : e.GOOGLE_INTEGRATION_CLIENT_ID,
    clientSecret: ownGmail ? e.GOOGLE_GMAIL_CLIENT_SECRET! : e.GOOGLE_INTEGRATION_CLIENT_SECRET,
    encryptionKey: e.ENCRYPTION_KEY,
  };
}

export function oauthClient(purpose: GooglePurpose = "calendar"): OAuthClient {
  const { clientId, clientSecret } = config(purpose);
  return { clientId, clientSecret, redirectUri: `${env().BETTER_AUTH_URL.replace(/\/$/, "")}/api/google/callback` };
}

export async function getConnection(purpose: GooglePurpose): Promise<Connection | null> {
  const [row] = await db().select().from(googleConnections).where(eq(googleConnections.purpose, purpose));
  return row ?? null;
}

export function toView(c: Connection): ConnectionView {
  const { purpose, googleEmail, status, calendarId, calendarName, lastSyncAt, lastError } = c;
  return { purpose, googleEmail, status, calendarId, calendarName, lastSyncAt, lastError };
}

/**
 * Stores a fresh grant. Reconnecting the same account keeps its calendar choice; a
 * different account starts over (events made in the old account's calendar stay there).
 */
export async function saveConnection(input: {
  purpose: GooglePurpose;
  googleEmail: string;
  refreshToken: string;
  scopes: string[];
}): Promise<Connection> {
  const { encryptionKey } = config();
  const existing = await getConnection(input.purpose);
  const sameAccount = existing?.googleEmail.toLowerCase() === input.googleEmail.toLowerCase();
  const values = {
    googleEmail: input.googleEmail,
    refreshTokenEnc: encryptSecret(input.refreshToken, encryptionKey),
    scopes: input.scopes,
    status: "ok" as const,
    lastError: null,
    ...(sameAccount ? {} : { calendarId: null, calendarName: null, calendarSyncToken: null, gmailHistoryId: null }),
  };
  tokenCache.delete(input.purpose);
  if (input.purpose === "calendar" && existing && !sameAccount) await forgetCalendarEvents();
  const [row] = await db()
    .insert(googleConnections)
    .values({ purpose: input.purpose, ...values })
    .onConflictDoUpdate({ target: googleConnections.purpose, set: values })
    .returning();
  return row!;
}

export async function updateConnection(
  purpose: GooglePurpose,
  patch: Partial<Pick<Connection, "calendarId" | "calendarName" | "calendarSyncToken" | "lastSyncAt" | "lastError">>,
) {
  await db().update(googleConnections).set(patch).where(eq(googleConnections.purpose, purpose));
}

/** Google refused our refresh token: show the Reconnect banner. (Phase 5 also sends a push.) */
export async function markNeedsReconnect(purpose: GooglePurpose, reason: string) {
  tokenCache.delete(purpose);
  const changed = await db()
    .update(googleConnections)
    .set({ status: "needs_reconnect", lastError: reason })
    .where(and(eq(googleConnections.purpose, purpose), eq(googleConnections.status, "ok")))
    .returning({ email: googleConnections.googleEmail });
  // Only on the change from ok → broken, so it's one alert, not one per failed call.
  if (changed.length) {
    await notifyAll({
      title: `Google ${purpose === "calendar" ? "Calendar" : "Gmail"} stopped syncing`,
      body: `Google stopped accepting ${APP_NAME}'s access for ${changed[0]!.email}. Tap to reconnect.`,
      tag: `google-${purpose}`,
      url: "/settings#google",
    });
  }
}

/** Clears every item's link to a calendar event (after switching account or calendar). */
export async function forgetCalendarEvents() {
  await db()
    .update(items)
    .set({ gcalEventId: null, gcalEtag: null, gcalSyncStatus: "none", gcalSyncedAt: null, gcalError: null })
    .where(isNotNull(items.gcalEventId));
}

/** Revokes the grant at Google (best effort) and forgets it here. */
export async function disconnect(purpose: GooglePurpose): Promise<void> {
  const row = await getConnection(purpose);
  if (!row) return;
  try {
    await revokeToken(decryptSecret(row.refreshTokenEnc, config(purpose).encryptionKey));
  } catch {
    // Key changed or Google unreachable: removing it here is what matters.
  }
  tokenCache.delete(purpose);
  await db().delete(googleConnections).where(eq(googleConnections.purpose, purpose));
  if (purpose === "calendar") await forgetCalendarEvents();
}

// ---------------------------------------------------------------------------
// Access tokens and API clients
// ---------------------------------------------------------------------------

const tokenCache = new Map<GooglePurpose, { token: string; expiresAt: number }>();

export async function accessToken(purpose: GooglePurpose): Promise<string> {
  const cached = tokenCache.get(purpose);
  if (cached && cached.expiresAt - 60_000 > Date.now()) return cached.token;
  const row = await getConnection(purpose);
  if (!row || row.status !== "ok") throw new GoogleAuthRevokedError("Google isn't connected");
  const { clientId, clientSecret, encryptionKey } = config(purpose);
  let refreshToken: string;
  try {
    refreshToken = decryptSecret(row.refreshTokenEnc, encryptionKey);
  } catch {
    await markNeedsReconnect(purpose, "The saved Google access can't be read (ENCRYPTION_KEY changed?)");
    throw new GoogleAuthRevokedError("Saved token can't be decrypted");
  }
  try {
    const fresh = await refreshAccessToken({ clientId, clientSecret }, refreshToken);
    tokenCache.set(purpose, { token: fresh.accessToken, expiresAt: fresh.expiresAt });
    return fresh.accessToken;
  } catch (error) {
    if (error instanceof GoogleAuthRevokedError) {
      await markNeedsReconnect(purpose, "Google stopped accepting Orbit's access. Reconnect to resume syncing.");
    }
    throw error;
  }
}

type TestHooks = { __orbitCalendarClient?: CalendarClient };

/** The Calendar API as the connected account. Tests install a fake on globalThis. */
export function calendarClient(): CalendarClient {
  const fake = (globalThis as TestHooks).__orbitCalendarClient;
  if (fake) return fake;
  return restCalendarClient(() => accessToken("calendar"));
}

type GmailHooks = { __orbitGmailClient?: GmailClient };

/** Gmail as the connected account. Tests install a fake on globalThis. */
export function gmailClient(): GmailClient {
  const fake = (globalThis as GmailHooks).__orbitGmailClient;
  if (fake) return fake;
  return restGmailClient(() => accessToken("gmail"));
}
