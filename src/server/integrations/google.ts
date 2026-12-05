import "server-only";
import type { GcalEventBody, GcalEventPatch } from "@/lib/gcal/event";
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
  description?: string;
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
  /**
   * With timeMax: expanded (single) events overlapping [timeMin, timeMax). Without: every
   * event ending after timeMin, not expanded (a repeating event comes once, as its series).
   */
  listEvents(calendarId: string, range: { timeMin: Date; timeMax?: Date }): Promise<RawEvent[]>;
  /** Throws GoogleApiError 404/410 when the event no longer exists. */
  getEvent(calendarId: string, eventId: string): Promise<RawEvent>;
  /** Changes only the given fields of an event Orbit didn't make (the user's own). */
  patchEvent(calendarId: string, eventId: string, patch: GcalEventPatch): Promise<EventRef>;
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
      const expand = Boolean(range.timeMax);
      for (let page = 0; page < (expand ? 4 : 20); page++) {
        const qs = new URLSearchParams({
          timeMin: range.timeMin.toISOString(),
          ...(range.timeMax ? { timeMax: range.timeMax.toISOString(), singleEvents: "true", orderBy: "startTime" } : {}),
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
    async getEvent(calendarId, eventId) {
      return call<RawEvent>("GET", `${cal(calendarId)}/events/${encodeURIComponent(eventId)}`);
    },
    async patchEvent(calendarId, eventId, patch) {
      const e = await call<EventRef>("PATCH", `${cal(calendarId)}/events/${encodeURIComponent(eventId)}`, patch);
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
 * Orbit never sends email — not even to the account itself (the user's rule, 2026-12-03).
 * `gmail.modify` (which includes reading) is asked for only so an email opened in Orbit is
 * marked read in Gmail. Google's scope would also allow sending, so the guarantee is the client
 * below: it reads, and its only write is adding/removing the UNREAD label on one message.
 */
export const GMAIL_MODIFY_SCOPE = "https://www.googleapis.com/auth/gmail.modify";
export const GMAIL_SCOPES = ["openid", "email", GMAIL_MODIFY_SCOPE];

export type GmailMessageRef = { id: string; threadId: string };

export interface GmailClient {
  getProfile(): Promise<{ emailAddress: string; historyId: string }>;
  /** Message ids added since `startHistoryId`. Throws GoogleApiError 404 when the id is too old. */
  listHistory(startHistoryId: string, pageToken?: string): Promise<{ added: GmailMessageRef[]; historyId: string; nextPageToken?: string }>;
  listMessages(query: string, max: number): Promise<GmailMessageRef[]>;
  getMessage(id: string): Promise<GmailMessage>;
  /** The one write: mark one message read or unread. */
  setUnread(id: string, unread: boolean): Promise<void>;
}

const UNREAD_ONLY = (body: unknown) => {
  const b = body as { addLabelIds?: unknown; removeLabelIds?: unknown };
  const keys = Object.keys(b ?? {});
  const isUnread = (v: unknown) => Array.isArray(v) && v.length === 1 && v[0] === "UNREAD";
  return keys.length === 1 && (isUnread(b.addLabelIds) || isUnread(b.removeLabelIds));
};

/**
 * Refuses everything except reads and the UNREAD label change. Exported for its unit test.
 * Anything to do with sending, drafts, trash, delete or other labels never reaches Gmail.
 */
export function assertAllowedGmailCall(method: string, path: string, body?: unknown) {
  if (method === "GET" && !/\/(send|drafts)\b/.test(path)) return;
  if (method === "POST" && /^\/messages\/[\w-]+\/modify$/.test(path) && UNREAD_ONLY(body)) return;
  throw new Error("Orbit only reads Gmail and marks emails read/unread");
}

export function restGmailClient(getAccessToken: () => Promise<string>): GmailClient {
  async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    assertAllowedGmailCall(method, path, body);
    const res = await fetch(`${GMAIL_API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${await getAccessToken()}`,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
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
    async setUnread(id, unread) {
      await call("POST", `/messages/${encodeURIComponent(id)}/modify`, unread ? { addLabelIds: ["UNREAD"] } : { removeLabelIds: ["UNREAD"] });
    },
  };
}
