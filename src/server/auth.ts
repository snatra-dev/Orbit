import "server-only";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { mcp } from "@better-auth/mcp";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { jwt } from "better-auth/plugins";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { isAllowedEmail } from "@/lib/allowlist";
import { MCP_CLIENT_ORIGINS, MCP_PATH } from "@/lib/config";
import { env } from "@/lib/env";
import { db, schema } from "./db";
import { UnauthorizedError } from "./errors";

const DAY = 60 * 60 * 24;

/** The MCP server's canonical URL: the OAuth resource / token audience (RFC 8707, RFC 9728). */
export function mcpResource(): string {
  return `${env().BETTER_AUTH_URL.replace(/\/$/, "")}${MCP_PATH}`;
}

function create() {
  const e = env();
  return betterAuth({
    secret: e.BETTER_AUTH_SECRET,
    baseURL: e.BETTER_AUTH_URL,
    database: drizzleAdapter(db(), { provider: "pg", schema }),
    advanced: { database: { generateId: "uuid" } },
    // Sign-in asks only for identity. Calendar/Gmail use a separate flow (Phase 4).
    socialProviders: {
      google: {
        clientId: e.GOOGLE_CLIENT_ID,
        clientSecret: e.GOOGLE_CLIENT_SECRET,
        prompt: "select_account",
      },
    },
    // Sign-in, OAuth token and consent endpoints: 60 requests/min per IP (stricter built-in
    // rules for sign-in paths still apply). In memory: best-effort per server instance.
    rateLimit: { window: 60, max: 60 }, // Better Auth enables it in production only
    session: {
      expiresIn: 90 * DAY, // long-lived: two personal devices
      updateAge: DAY, // sliding refresh, at most once a day
    },
    databaseHooks: {
      user: {
        create: {
          // Allowlist check #1: nobody outside ALLOWED_EMAILS ever gets a user row.
          before: async (user) => {
            if (!user.emailVerified || !isAllowedEmail(user.email, env().ALLOWED_EMAILS)) {
              throw new APIError("FORBIDDEN", { message: "This account is not allowed." });
            }
            return { data: user };
          },
        },
      },
    },
    // The JWT plugin's own /token endpoint would clash with OAuth; access tokens come from /oauth2/token.
    disabledPaths: ["/token"],
    plugins: [
      // Phase 6: Orbit as the OAuth 2.1 authorization server for its MCP endpoint (Claude connectors).
      jwt({ disableSettingJwtHeader: true }),
      mcp({
        loginPage: "/sign-in",
        consentPage: "/oauth/consent",
        resource: mcpResource(),
      }),
      // Claude identifies itself with a Client ID Metadata Document; no open client registration.
      cimd({
        fetchClientMetadataResource,
        metadataProfile: "mcp-2026-07-28",
        isMetadataDocumentUrlAllowed: (url) => MCP_CLIENT_ORIGINS.includes(new URL(url).origin),
      }),
      nextCookies(), // must stay last
    ],
  });
}

type Auth = ReturnType<typeof create>;
const globalForAuth = globalThis as unknown as { __orbitAuth?: Auth };

export function auth(): Auth {
  globalForAuth.__orbitAuth ??= create();
  return globalForAuth.__orbitAuth;
}

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  image: string | null;
};

/**
 * The signed-in, allowlisted user, or null. Deduplicated per request.
 * Allowlist check #3 (see CLAUDE.md): the allowlist is re-checked on every call, so
 * removing an address from ALLOWED_EMAILS locks that account out immediately.
 */
export const getUser = cache(async (): Promise<SessionUser | null> => {
  // Read the request first: it marks the route as dynamic, so `next build` never tries
  // to prerender a private page (or touch env/DB) at build time.
  const requestHeaders = await headers();
  const session = await auth().api.getSession({ headers: requestHeaders });
  if (!session) return null;
  const { id, name, email, image } = session.user;
  if (!isAllowedEmail(email, env().ALLOWED_EMAILS)) return null;
  return { id, name, email, image: image ?? null };
});

/** For server actions, route handlers and MCP tools: throws when not authorised. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getUser();
  if (!user) throw new UnauthorizedError();
  return user;
}

/** For pages and layouts: sends the visitor to the sign-in page instead of throwing. */
export async function requireUserOrRedirect(): Promise<SessionUser> {
  const user = await getUser();
  if (!user) redirect("/sign-in?error=signed_out");
  return user;
}
