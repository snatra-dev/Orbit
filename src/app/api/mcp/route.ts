import { requireMcpAuth } from "@better-auth/mcp";
import { createMcpHandler, type McpHttpHandler } from "@modelcontextprotocol/server";
import { eq } from "drizzle-orm";
import { isAllowedEmail } from "@/lib/allowlist";
import { env } from "@/lib/env";
import { auth, mcpResource } from "@/server/auth";
import { db, schema } from "@/server/db";
import { limitRequest } from "@/lib/rate-limit";
import { createOrbitServer } from "@/server/mcp/tools";
import { TOKEN_PREFIX, verifyApiToken } from "@/server/services/api-tokens";
import { hasConsent } from "@/server/services/connected-apps";

/**
 * The MCP server (Streamable HTTP; 2026-07-28 natively, 2025-era clients via the stateless
 * fallback). Two ways in:
 * - OAuth access tokens issued by Orbit itself (Claude's custom connector): verified by
 *   Better Auth's requireMcpAuth (signature, issuer, audience = this URL, expiry), then the
 *   token's user is re-checked against ALLOWED_EMAILS (allowlist check #3).
 * - Personal access tokens (`Bearer orbit_…`, Settings → Claude) for Claude Code or scripts.
 * Anything else gets 401 + `WWW-Authenticate: Bearer resource_metadata=…` so clients can
 * discover the OAuth flow.
 */
export const maxDuration = 60;

let handler: McpHttpHandler | undefined;
const mcp = () => (handler ??= createMcpHandler(() => createOrbitServer(), { legacy: "stateless" }));

async function isAllowedUser(userId: unknown): Promise<boolean> {
  if (typeof userId !== "string") return false;
  const [row] = await db().select({ email: schema.user.email }).from(schema.user).where(eq(schema.user.id, userId));
  return Boolean(row && isAllowedEmail(row.email, env().ALLOWED_EMAILS));
}

async function handle(request: Request): Promise<Response> {
  const limited = limitRequest(request, "mcp", 120);
  if (limited) return limited;
  const authorization = request.headers.get("authorization") ?? "";
  const presented = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";

  if (presented.startsWith(TOKEN_PREFIX) && (await verifyApiToken(presented))) {
    return mcp().fetch(request);
  }

  // OAuth (or nothing / an invalid token, which this answers with the 401 challenge).
  const guarded = requireMcpAuth(
    auth(),
    async (req, claims) => {
      // Disconnecting the app in Settings removes its consent: refuse its remaining tokens at once.
      const allowed =
        (await isAllowedUser(claims.sub)) &&
        typeof claims.azp === "string" &&
        (await hasConsent(claims.sub as string, claims.azp));
      if (!allowed) {
        return Response.json({ error: "forbidden", error_description: "This account is not allowed." }, { status: 403 });
      }
      return mcp().fetch(req);
    },
    { resource: mcpResource() },
  );
  return guarded(request);
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
