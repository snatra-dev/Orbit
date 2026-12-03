import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { after, NextResponse, type NextRequest } from "next/server";
import { getUser } from "@/server/auth";
import { CALENDAR_SCOPES, exchangeCode, GMAIL_SCOPES, GoogleApiError, OAUTH_COOKIE } from "@/server/integrations/google";
import { ensureCalendar, relinkCalendarEvents, syncDirty } from "@/server/services/calendar-sync";
import { resetGmailCursor, scanGmail } from "@/server/services/gmail";
import { oauthClient, saveConnection } from "@/server/services/google";

/** Google redirects here after the consent screen. Result is shown in Settings via ?google=. */
export async function GET(request: NextRequest) {
  let purpose: "calendar" | "gmail" = "calendar";
  const back = (result: string) => {
    const url = new URL("/settings", request.url);
    url.searchParams.set(purpose === "gmail" ? "gmail" : "google", result);
    url.hash = purpose === "gmail" ? "gmail" : "google";
    return NextResponse.redirect(url);
  };

  if (!(await getUser())) return NextResponse.redirect(new URL("/sign-in?error=signed_out", request.url));

  const jar = await cookies();
  const raw = jar.get(OAUTH_COOKIE)?.value;
  jar.delete({ name: OAUTH_COOKIE, path: "/api/google" });

  const params = request.nextUrl.searchParams;
  if (params.get("error")) return back(params.get("error") === "access_denied" ? "denied" : "error");

  type Saved = { state: string; verifier: string; purpose: "calendar" | "gmail" };
  let saved: Saved | null;
  try {
    saved = raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    saved = null;
  }
  const state = params.get("state") ?? "";
  const code = params.get("code");
  if (
    !saved ||
    !code ||
    state.length !== saved.state.length ||
    !timingSafeEqual(Buffer.from(state), Buffer.from(saved.state))
  ) {
    return back("expired");
  }

  purpose = saved.purpose === "gmail" ? "gmail" : "calendar";

  try {
    const grant = await exchangeCode(oauthClient(purpose), code, saved.verifier);
    // Google's consent screen lets people untick individual permissions.
    const wanted = purpose === "gmail" ? GMAIL_SCOPES : CALENDAR_SCOPES;
    const missing = wanted.filter((s) => s.startsWith("https://") && !grant.scopes.includes(s));
    if (missing.length) return back("missing_scopes");
    if (!grant.refreshToken || !grant.email) return back("error");

    await saveConnection({
      purpose,
      googleEmail: grant.email,
      refreshToken: grant.refreshToken,
      scopes: grant.scopes,
    });
    if (purpose === "gmail") {
      await resetGmailCursor();
      // First scan (the past week) after responding; results appear in the Review inbox.
      after(() => scanGmail({ now: new Date() }).catch((e: unknown) => console.error("First Gmail scan failed:", e)));
      return back("connected");
    }
    await ensureCalendar();
    // Back-fill existing items after responding; Settings shows progress via "last synced".
    // Re-link events left from an earlier connection first, so nothing is created twice.
    after(async () => {
      await relinkCalendarEvents().catch((e: unknown) => console.error("Re-linking calendar events failed:", e));
      await syncDirty({ now: new Date() });
    });
    return back("connected");
  } catch (error) {
    console.error("Google connect failed:", error);
    if (error instanceof GoogleApiError && error.status === 403) return back("api_disabled");
    return back("error");
  }
}
