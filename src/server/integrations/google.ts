import "server-only";
import type { GcalEventBody } from "@/lib/gcal/event";
import type { GmailMessage } from "@/lib/gmail/message";

/**
 * Thin REST wrappers for Google OAuth and Calendar v3. Plain fetch instead of `googleapis`
 * (a ~100 MB package for four endpoints); everything here is documented REST.
 * docs: developers.google.com/identity/protocols/oauth2/web-server,
 *       developers.google.com/workspace/calendar/api/v3/reference
 */

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const CALENDAR_API = "https://www.googleapis.com/calendar/v3";

/** Cookie holding PKCE verifier + state between /api/google/connect and /callback. */
export const OAUTH_COOKIE = "orbit_google_oauth";

/** Calendar scopes: create the Orbit calendar, list calendars (to pick one), read/write events. */
export const CALENDAR_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/calendar.app.created",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events",
];

/** Google refused the refresh token (`invalid_grant`): revoked, expired or password changed. */
export class GoogleAuthRevokedError extends Error {
  constructor(message = "Google access was revoked or has expired") {
    super(message);
    this.name = "GoogleAuthRevokedError";
  }
}

export class GoogleApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "GoogleApiError";
  }
}

export type OAuthClient = { clientId: string; clientSecret: string; redirectUri: string };

export function buildAuthUrl(
  client: OAuthClient,
  opts: { scopes: string[]; state: string; codeChallenge: string; loginHint?: string },
): string {
  const url = new URL(AUTH_URL);
  url.search = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: client.redirectUri,
    response_type: "code",
    scope: opts.scopes.join(" "),
    access_type: "offline", // → refresh token
    prompt: "consent select_account", // always return a refresh token; let the user pick the account
    // No include_granted_scopes: a token carries only what this connection asks for, so an
    // old grant (e.g. gmail.send) can't ride along into a new one.
    state: opts.state,
    code_challenge: opts.codeChallenge,
    code_challenge_method: "S256",
    ...(opts.loginHint ? { login_hint: opts.loginHint } : {}),
  }).toString();
  return url.toString();
}

type TokenResponse = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  id_token?: string;
};

async function postToken(body: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => ({}))) as Partial<TokenResponse> & {
    error?: string;
    error_description?: string;
  };
  if (!res.ok) {
    if (json.error === "invalid_grant") throw new GoogleAuthRevokedError(json.error_description);
    throw new GoogleApiError(res.status, json.error_description ?? json.error ?? `Token request failed (${res.status})`);
  }
  return json as TokenResponse;
}

export async function exchangeCode(client: OAuthClient, code: string, codeVerifier: string) {
  const token = await postToken({
    grant_type: "authorization_code",
    code,
    code_verifier: codeVerifier,
    client_id: client.clientId,
    client_secret: client.clientSecret,
    redirect_uri: client.redirectUri,
  });
  return {
    accessToken: token.access_token,
    expiresAt: Date.now() + token.expires_in * 1000,
    refreshToken: token.refresh_token ?? null,
    scopes: token.scope?.split(" ") ?? [],
    email: token.id_token ? emailFromIdToken(token.id_token) : null,
  };
}

export async function refreshAccessToken(client: Omit<OAuthClient, "redirectUri">, refreshToken: string) {
  const token = await postToken({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: client.clientId,
    client_secret: client.clientSecret,
  });
  return { accessToken: token.access_token, expiresAt: Date.now() + token.expires_in * 1000 };
}

/** Best effort: Google forgets the grant. Failure (already revoked) is fine. */
export async function revokeToken(token: string): Promise<void> {
  await fetch(REVOKE_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
  }).catch(() => undefined);
}

/**
 * The ID token comes straight from Google's token endpoint over TLS, so its payload can be
 * read without verifying the signature (Google's OpenID Connect docs allow this).
 */
export function emailFromIdToken(idToken: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf8")) as {
      email?: string;
    };
    return payload.email ?? null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Calendar v3
// ---------------------------------------------------------------------------

export type CalendarSummary = {
  id: string;
  summary: string;
  accessRole: string;
  primary: boolean;
  /** Ticked in the Google Calendar UI. */
  selected: boolean;
};
export type EventRef = { id: string; etag: string };

type EventTimeRaw = { date?: string; dateTime?: string; timeZone?: string };
/** The parts of a Calendar API `Event` that Orbit reads. */
export type RawEvent = {
  id: string;
  etag?: string;
  status?: "confirmed" | "tentative" | "cancelled";
  summary?: string;
  updated?: string;
  htmlLink?: string;
  start?: EventTimeRaw;
  end?: EventTimeRaw;
  recurrence?: string[];
  recurringEventId?: string;
  transparency?: "opaque" | "transparent";
  extendedProperties?: { private?: Record<string, string> };
};
export type ChangesPage = { items: RawEvent[]; nextPageToken?: string; nextSyncToken?: string };

/** What the sync service needs; the real one is REST, tests pass a fake. */
export interface CalendarClient {
  /** Calendars with at least this access (default `writer`). */
  listCalendars(minAccessRole?: "reader" | "writer"): Promise<CalendarSummary[]>;
  /** Expanded (single) events overlapping [timeMin, timeMax). */
  listEvents(calendarId: string, range: { timeMin: Date; timeMax: Date }): Promise<RawEvent[]>;
  /**
   * One page of changes for incremental sync. Without a sync token: everything (the last
   * page carries the first token). Throws GoogleApiError 410 when the token has expired.
   */
  listChanges(calendarId: string, opts: { syncToken?: string | null; pageToken?: string }): Promise<ChangesPage>;
  createCalendar(summary: string): Promise<CalendarSummary>;
  insertEvent(calendarId: string, body: GcalEventBody): Promise<EventRef>;
  /** Throws GoogleApiError 404/410 when the event no longer exists. */
  updateEvent(calendarId: string, eventId: string, body: GcalEventBody): Promise<EventRef>;
  /** Already-gone events count as deleted. */
  deleteEvent(calendarId: string, eventId: string): Promise<void>;
}

export function restCalendarClient(getAccessToken: () => Promise<string>): CalendarClient {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${CALENDAR_API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${await getAccessToken()}`,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
    if (res.status === 204) return undefined as T;
    const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    if (!res.ok) throw new GoogleApiError(res.status, json.error?.message ?? `Calendar API error ${res.status}`);
    return json as T;
  }
  const cal = (id: string) => `/calendars/${encodeURIComponent(id)}`;
  type RawCalendar = {
    id: string;
    summary: string;
    summaryOverride?: string;
    accessRole?: string;
    primary?: boolean;
    selected?: boolean;
  };
  const toSummary = (c: RawCalendar): CalendarSummary => ({
    id: c.id,
    summary: c.summaryOverride ?? c.summary,
    accessRole: c.accessRole ?? "owner",
    primary: Boolean(c.primary),
    selected: Boolean(c.selected),
  });

  return {
    async listEvents(calendarId, range) {
      const out: RawEvent[] = [];
      let pageToken: string | undefined;
      for (let page = 0; page < 4; page++) {
        const qs = new URLSearchParams({
          timeMin: range.timeMin.toISOString(),
          timeMax: range.timeMax.toISOString(),
          singleEvents: "true",
          orderBy: "startTime",
          maxResults: "250",
          ...(pageToken ? { pageToken } : {}),
        });
        const res = await call<{ items?: RawEvent[]; nextPageToken?: string }>("GET", `${cal(calendarId)}/events?${qs}`);
        out.push(...(res.items ?? []));
        pageToken = res.nextPageToken;
        if (!pageToken) break;
      }
      return out;
    },
    async listChanges(calendarId, opts) {
      const qs = new URLSearchParams({
        maxResults: "250",
        ...(opts.syncToken ? { syncToken: opts.syncToken } : {}),
        ...(opts.pageToken ? { pageToken: opts.pageToken } : {}),
      });
      const res = await call<ChangesPage & { items?: RawEvent[] }>("GET", `${cal(calendarId)}/events?${qs}`);
      return { items: res.items ?? [], nextPageToken: res.nextPageToken, nextSyncToken: res.nextSyncToken };
    },
    async listCalendars(minAccessRole = "writer") {
      const out: CalendarSummary[] = [];
      let pageToken: string | undefined;
      do {
        const qs = new URLSearchParams({ minAccessRole, ...(pageToken ? { pageToken } : {}) });
        const page = await call<{ items?: RawCalendar[]; nextPageToken?: string }>(
          "GET",
          `/users/me/calendarList?${qs}`,
        );
        out.push(...(page.items ?? []).map(toSummary));
        pageToken = page.nextPageToken;
      } while (pageToken);
      return out;
    },
    async createCalendar(summary) {
      const created = await call<RawCalendar>("POST", "/calendars", { summary, timeZone: "Asia/Kolkata" });
      return toSummary({ ...created, accessRole: "owner", selected: true });
    },
    async insertEvent(calendarId, body) {
      const e = await call<EventRef>("POST", `${cal(calendarId)}/events`, body);
      return { id: e.id, etag: e.etag };
    },
    async updateEvent(calendarId, eventId, body) {
      const e = await call<EventRef>("PUT", `${cal(calendarId)}/events/${encodeURIComponent(eventId)}`, body);
      return { id: e.id, etag: e.etag };
    },
    async deleteEvent(calendarId, eventId) {
      try {
        await call("DELETE", `${cal(calendarId)}/events/${encodeURIComponent(eventId)}`);
      } catch (error) {
        if (error instanceof GoogleApiError && (error.status === 404 || error.status === 410)) return;
        throw error;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Gmail v1 (Phase 7)
// ---------------------------------------------------------------------------

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";

/**
 * Read mail only. Orbit never sends email — not even to the account itself (the user's rule,
 * 2026-12-03): there is no send scope and no send code, and the client below can only make
 * GET requests.
 */
export const GMAIL_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/gmail.readonly"];

export type GmailMessageRef = { id: string; threadId: string };

export interface GmailClient {
  getProfile(): Promise<{ emailAddress: string; historyId: string }>;
  /** Message ids added since `startHistoryId`. Throws GoogleApiError 404 when the id is too old. */
  listHistory(startHistoryId: string, pageToken?: string): Promise<{ added: GmailMessageRef[]; historyId: string; nextPageToken?: string }>;
  listMessages(query: string, max: number): Promise<GmailMessageRef[]>;
  getMessage(id: string): Promise<GmailMessage>;
}

export function restGmailClient(getAccessToken: () => Promise<string>): GmailClient {
  // Read-only by construction: no method other than GET ever reaches Gmail.
  async function call<T>(method: "GET", path: string): Promise<T> {
    if (method !== "GET" || /\/(send|drafts)\b/.test(path)) throw new Error("Orbit only reads Gmail");
    const res = await fetch(`${GMAIL_API}${path}`, {
      method,
      headers: { authorization: `Bearer ${await getAccessToken()}` },
      cache: "no-store",
    });
    const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    if (!res.ok) throw new GoogleApiError(res.status, json.error?.message ?? `Gmail API error ${res.status}`);
    return json as T;
  }
  return {
    getProfile: () => call("GET", "/profile"),
    async listHistory(startHistoryId, pageToken) {
      const qs = new URLSearchParams({ startHistoryId, historyTypes: "messageAdded", maxResults: "500", ...(pageToken ? { pageToken } : {}) });
      const res = await call<{
        history?: { messagesAdded?: { message: GmailMessageRef }[] }[];
        historyId: string;
        nextPageToken?: string;
      }>("GET", `/history?${qs}`);
      const added = (res.history ?? []).flatMap((h) => (h.messagesAdded ?? []).map((m) => ({ id: m.message.id, threadId: m.message.threadId })));
      return { added, historyId: res.historyId, nextPageToken: res.nextPageToken };
    },
    async listMessages(query, max) {
      const out: GmailMessageRef[] = [];
      let pageToken: string | undefined;
      do {
        const qs = new URLSearchParams({ q: query, maxResults: String(Math.min(100, max - out.length)), ...(pageToken ? { pageToken } : {}) });
        const res = await call<{ messages?: GmailMessageRef[]; nextPageToken?: string }>("GET", `/messages?${qs}`);
        out.push(...(res.messages ?? []));
        pageToken = res.nextPageToken;
      } while (pageToken && out.length < max);
      return out.slice(0, max);
    },
    getMessage: (id) => call("GET", `/messages/${encodeURIComponent(id)}?format=full`),
  };
}
