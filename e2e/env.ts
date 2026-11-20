import { createHmac } from "node:crypto";

/**
 * Everything the smoke tests run against is local and throwaway: an in-memory Postgres
 * (PGlite), dummy Google keys, and a hand-made session for a fake allowlisted user.
 * No real accounts or secrets are involved.
 */
export const E2E_PORT = 3100;
export const E2E_DB_PORT = 5544;
export const BASE_URL = `http://localhost:${E2E_PORT}`;

export const E2E_USER = { name: "E2E Tester", email: "e2e@example.com" };
export const E2E_SESSION_TOKEN = "e2e-session-token-not-a-secret-000000";

/** The tick endpoint's shared secret in tests. */
export const E2E_CRON_SECRET = "e2e-cron-secret-not-used-anywhere-else-000";

export const E2E_ENV = {
  DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${E2E_DB_PORT}/postgres`,
  // PGlite's socket server can't run several queries at once over separate connections.
  DATABASE_POOL_MAX: "1",
  BETTER_AUTH_SECRET: "e2e-only-secret-not-used-anywhere-else-0123",
  BETTER_AUTH_URL: BASE_URL,
  GOOGLE_CLIENT_ID: "e2e-dummy",
  GOOGLE_CLIENT_SECRET: "e2e-dummy",
  ALLOWED_EMAILS: E2E_USER.email,
  // Lets Settings offer "Connect Google Calendar"; the redirect is intercepted in the tests.
  GOOGLE_INTEGRATION_CLIENT_ID: "e2e-integration.apps.googleusercontent.com",
  GOOGLE_INTEGRATION_CLIENT_SECRET: "e2e-dummy",
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  CRON_SECRET: E2E_CRON_SECRET,
};

/** Better Auth's signed session cookie value: `<token>.<base64 HMAC-SHA256>`. */
export function sessionCookieValue(): string {
  const signature = createHmac("sha256", E2E_ENV.BETTER_AUTH_SECRET).update(E2E_SESSION_TOKEN).digest("base64");
  return encodeURIComponent(`${E2E_SESSION_TOKEN}.${signature}`);
}
