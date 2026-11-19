import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Allowlist check #2 — a cheap, optimistic redirect only. It looks at whether a session
 * cookie exists, nothing more. Real authorisation is requireUser() in every page,
 * action, route handler and MCP tool. Never rely on this file alone.
 */
export function proxy(request: NextRequest) {
  const hasSession = Boolean(getSessionCookie(request));
  const { pathname, searchParams } = request.nextUrl;

  // Public: the offline fallback page the service worker caches.
  if (pathname === "/offline") return NextResponse.next();

  if (pathname === "/sign-in") {
    // `?error=` is how a page says "your cookie is stale/rejected" — don't bounce back
    // to /today in that case or the two would redirect to each other forever.
    return hasSession && !searchParams.has("error")
      ? NextResponse.redirect(new URL("/today", request.url))
      : NextResponse.next();
  }
  if (!hasSession) {
    return NextResponse.redirect(new URL("/sign-in", request.url));
  }
  return NextResponse.next();
}

export const config = {
  // Everything except API routes (they authenticate themselves), Next internals and static files.
  // (incl. the service worker /sw.js and /manifest.webmanifest).
  matcher: ["/((?!api|_next/static|_next/image|.*\\.(?:svg|png|ico|webmanifest|txt|js)$).*)"],
};
