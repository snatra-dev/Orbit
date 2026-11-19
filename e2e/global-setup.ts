import { BASE_URL, sessionCookieValue } from "./env";

/**
 * Warms the dev server up before the tests: compiles the main pages, and gets past
 * PGlite's socket server occasionally failing the very first query after `next dev`
 * starts ("unnamed prepared statement does not exist" — a test-database quirk, not an
 * app bug; real Postgres doesn't do this).
 */
export default async function globalSetup() {
  const headers = { cookie: `better-auth.session_token=${sessionCookieValue()}` };
  for (const path of ["/today", "/list", "/board"]) {
    let lastStatus = 0;
    for (let attempt = 0; attempt < 6; attempt++) {
      const response = await fetch(`${BASE_URL}${path}`, { headers, redirect: "manual" });
      lastStatus = response.status;
      if (response.ok) break;
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (lastStatus !== 200) throw new Error(`Warm-up: ${path} kept answering ${lastStatus}`);
  }
}
