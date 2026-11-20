import { auth } from "@/server/auth";

/**
 * OAuth / MCP discovery documents at the site root, served by Better Auth's provider
 * plugins (they match on the request path):
 * - /.well-known/oauth-protected-resource[/api/mcp]   RFC 9728, for the MCP endpoint
 * - /.well-known/oauth-authorization-server/api/auth  RFC 8414 (issuer = <app>/api/auth)
 * - /.well-known/openid-configuration/api/auth        OIDC discovery
 * Anything else here is a 404.
 */
async function handle(request: Request) {
  const response = await auth().handler(request);
  return response.status === 404 ? new Response("Not found", { status: 404 }) : response;
}

export const GET = handle;
export const HEAD = handle;
