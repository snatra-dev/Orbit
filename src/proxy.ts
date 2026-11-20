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

  // Public: the offline fallback page the service worker caches, and OAuth/MCP discovery
  // documents (Claude reads them before signing in).
  if (pathname === "/offline" || pathname.startsWith("/.well-known/")) return NextResponse.next();

  if (pathname === "/sign-in") {
    // `?error=` is how a page says "your cookie is stale/rejected" — don't bounce back
    // to /today in that case or the two would redirect to each other forever.
    // A signed OAuth request (`sig`, e.g. prompt=login from Claude's connect flow) must reach
    // the page even with a session, or the authorization can't resume.
    return hasSession && !searchParams.has("error") && !searchParams.has("sig")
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
