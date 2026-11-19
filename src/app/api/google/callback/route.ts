import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { after, NextResponse, type NextRequest } from "next/server";
import { getUser } from "@/server/auth";
import { CALENDAR_SCOPES, exchangeCode, GoogleApiError, OAUTH_COOKIE } from "@/server/integrations/google";
import { ensureCalendar, syncDirty } from "@/server/services/calendar-sync";
import { oauthClient, saveConnection } from "@/server/services/google";

/** Google redirects here after the consent screen. Result is shown in Settings via ?google=. */
export async function GET(request: NextRequest) {
  const back = (result: string) => {
    const url = new URL("/settings", request.url);
    url.searchParams.set("google", result);
    url.hash = "google";
    return NextResponse.redirect(url);
  };

  if (!(await getUser())) return NextResponse.redirect(new URL("/sign-in?error=signed_out", request.url));

  const jar = await cookies();
  const raw = jar.get(OAUTH_COOKIE)?.value;
  jar.delete({ name: OAUTH_COOKIE, path: "/api/google" });

  const params = request.nextUrl.searchParams;
  if (params.get("error")) return back(params.get("error") === "access_denied" ? "denied" : "error");

  type Saved = { state: string; verifier: string; purpose: "calendar" };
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

  try {
    const grant = await exchangeCode(oauthClient(), code, saved.verifier);
    // Google's consent screen lets people untick individual permissions.
    const missing = CALENDAR_SCOPES.filter((s) => s.startsWith("https://") && !grant.scopes.includes(s));
    if (missing.length) return back("missing_scopes");
    if (!grant.refreshToken || !grant.email) return back("error");

    await saveConnection({
      purpose: saved.purpose,
      googleEmail: grant.email,
      refreshToken: grant.refreshToken,
      scopes: grant.scopes,
    });
    await ensureCalendar();
    // Back-fill existing items after responding; Settings shows progress via "last synced".
    after(() => syncDirty({ now: new Date() }));
    return back("connected");
  } catch (error) {
    console.error("Google connect failed:", error);
    if (error instanceof GoogleApiError && error.status === 403) return back("api_disabled");
    return back("error");
  }
}
