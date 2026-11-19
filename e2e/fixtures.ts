import { test as base, expect } from "@playwright/test";
import { sessionCookieValue } from "./env";

/** `test` with the seeded test user's session cookie already set. */
export const test = base.extend({
  // (Named `provide`, not Playwright's usual `use`, so the React hooks lint rule leaves it alone.)
  context: async ({ context, baseURL }, provide) => {
    await context.addCookies([
      {
        name: "better-auth.session_token",
        value: sessionCookieValue(),
        url: baseURL!,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    await provide(context);
  },
});

export { expect };

/** A short random suffix so repeated runs against the same database don't collide. */
export const tag = () => Math.random().toString(36).slice(2, 6);
