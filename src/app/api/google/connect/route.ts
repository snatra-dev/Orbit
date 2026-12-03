import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { limitRequest } from "@/lib/rate-limit";
import { getUser } from "@/server/auth";
import { buildAuthUrl, CALENDAR_SCOPES, GMAIL_SCOPES, OAUTH_COOKIE } from "@/server/integrations/google";
import { getConnection, hasSeparateGmailClient, isGoogleConfigured, oauthClient } from "@/server/services/google";

/**
 * Starts the Google Calendar (default) or Gmail (`?purpose=gmail`) connect flow, separate
 * from sign-in (docs/GOOGLE_SETUP.md):
 * PKCE + state kept in a short-lived httpOnly cookie, checked again in /api/google/callback.
 */

export async function GET(request: NextRequest) {
  const limited = limitRequest(request, "google-connect", 10);
  if (limited) return limited;
  const settingsUrl = new URL("/settings", request.url);
  const purpose = request.nextUrl.searchParams.get("purpose") === "gmail" ? "gmail" : "calendar";
  if (!(await getUser())) return NextResponse.redirect(new URL("/sign-in?error=signed_out", request.url));
  if (!isGoogleConfigured()) {
    settingsUrl.searchParams.set(purpose === "gmail" ? "gmail" : "google", "not_configured");
    return NextResponse.redirect(settingsUrl);
  }

  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  // Gmail usually uses the same account as Calendar: suggest it — unless Gmail has its own
  // client, which only accepts the (different) account that owns it.
  const existing =
    (await getConnection(purpose)) ??
    (purpose === "gmail" && hasSeparateGmailClient() ? null : await getConnection("calendar"));

  (await cookies()).set(OAUTH_COOKIE, JSON.stringify({ state, verifier, purpose }), {
    httpOnly: true,
    secure: request.nextUrl.protocol === "https:",
    sameSite: "lax", // sent on Google's top-level redirect back to us
    path: "/api/google",
    maxAge: 600,
  });

  return NextResponse.redirect(
    buildAuthUrl(oauthClient(purpose), {
      scopes: purpose === "gmail" ? GMAIL_SCOPES : CALENDAR_SCOPES,
      state,
      codeChallenge: challenge,
      loginHint: existing?.googleEmail,
    }),
  );
}
