import { createHash, randomBytes } from "node:crypto";
import type { APIRequestContext, Page } from "@playwright/test";
import { BASE_URL } from "./env";
import { expect, tag, test } from "./fixtures";

const MCP = `${BASE_URL}/api/mcp`;
const HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" };

/** One JSON-RPC call; returns the parsed result (SSE or JSON response). */
async function rpc(request: APIRequestContext, token: string, method: string, params?: unknown) {
  const res = await request.post(MCP, {
    headers: { ...HEADERS, authorization: `Bearer ${token}` },
    data: { jsonrpc: "2.0", id: 1, method, params },
  });
  const text = await res.text();
  const line = text.split("\n").find((l) => l.startsWith("data: ")) ?? text;
  return { status: res.status(), body: res.ok() ? JSON.parse(line.replace(/^data: /, "")) : text };
}

async function tool(request: APIRequestContext, token: string, name: string, args: Record<string, unknown>) {
  const { status, body } = await rpc(request, token, "tools/call", { name, arguments: args });
  expect(status).toBe(200);
  const result = body.result as { isError?: boolean; content: { text: string }[] };
  return { isError: Boolean(result.isError), data: result.isError ? result.content[0]!.text : JSON.parse(result.content[0]!.text) };
}

async function createToken(page: Page, name: string): Promise<string> {
  await page.goto("/settings#claude");
  await page.waitForLoadState("networkidle");
  const claude = page.locator("section", { has: page.getByRole("heading", { name: "Claude" }) });
  await claude.getByLabel("Token name").fill(name);
  await claude.getByRole("button", { name: "Create token" }).click();
  const token = await claude.getByLabel("New token", { exact: true }).textContent();
  expect(token).toMatch(/^orbit_[\w-]{40,}$/);
  return token!;
}

test("personal token: Claude's tools go through the same services as the app", async ({ page }) => {
  const token = await createToken(page, `Claude Code ${tag()}`);
  const req = page.request;

  const listed = await rpc(req, token, "tools/list");
  const names = listed.body.result.tools.map((t: { name: string }) => t.name);
  expect(names).toEqual(expect.arrayContaining(["list_areas", "add_task", "add_event", "list_items", "get_upcoming", "update_item", "complete_item", "delete_item", "set_reminders"]));

  const title = `MCP essay ${tag()}`;
  const added = await tool(req, token, "add_task", { title, due: "in 5 days 5pm", area: "academics", priority: 1 });
  expect(added.isError).toBe(false);
  expect(added.data.added).toMatchObject({ title, type: "task", area: "academics", priority: 1, days_left: 5, source: "claude" });
  const id = added.data.added.id as string;

  const found = await tool(req, token, "list_items", { query: title });
  expect(found.data.items.map((i: { id: string }) => i.id)).toEqual([id]);

  const moved = await tool(req, token, "update_item", { id, due: "in 9 days", notes: "Chapters 3-5" });
  expect(moved.data.updated).toMatchObject({ days_left: 9, all_day: true });

  const reminders = await tool(req, token, "set_reminders", { id, mode: "custom", days_before: [3, 1] });
  // 3 days before, 1 day before, the due day — then it keeps going daily while overdue.
  const due = moved.data.updated.due as string;
  const shift = (d: number) => new Date(Date.parse(`${due}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
  expect(reminders.data.next_reminders.slice(0, 3)).toEqual([shift(-3), shift(-1), due]);

  expect((await tool(req, token, "add_task", { title: "x", area: "nowhere" })).data).toMatch(/Unknown area "nowhere"/);
  expect((await tool(req, token, "add_event", { title: "x", start: "blorp" })).data).toMatch(/Couldn't read "blorp" as a date/);

  // The app shows it, with Claude as the source of the change.
  await page.goto(`/list?q=${encodeURIComponent(title)}`);
  await expect(page.getByRole("main").getByRole("listitem").filter({ hasText: title })).toBeVisible();

  const done = await tool(req, token, "complete_item", { id });
  expect(done.data.done.status).toBe("done");

  // Revoked tokens stop working at once.
  await page.goto("/settings#claude");
  await page.waitForLoadState("networkidle");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: /^Revoke Claude Code/ }).first().click();
  await expect(page.getByText("Token revoked")).toBeVisible();
  expect((await rpc(req, token, "tools/list")).status).toBe(401);
});

test("OAuth: consent, code + PKCE, MCP call, refresh, disconnect", async ({ page, playwright }) => {
  const req = page.request;
  // Claude's servers call the token and MCP endpoints without any browser cookies.
  const api = await playwright.request.newContext({ baseURL: BASE_URL });
  const redirectUri = "http://127.0.0.1:3999/callback";

  // A public client (Claude registers itself with a metadata document; here we create one).
  const createRes = await req.post("/api/auth/oauth2/create-client", {
    headers: { origin: BASE_URL },
    data: {
      client_name: `E2E connector ${tag()}`,
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
      // Loopback redirect (like Claude Code's) is allowed for native apps.
      application_type: "native",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
  });
  expect(createRes.ok(), await createRes.text()).toBe(true);
  const clientId = (await createRes.json()).client_id as string;

  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authorize = new URL("/api/auth/oauth2/authorize", BASE_URL);
  authorize.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "openid offline_access",
    state: "s123",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: MCP,
  }).toString();

  let callback: URL | null = null;
  await page.route("http://127.0.0.1:3999/**", async (route) => {
    callback = new URL(route.request().url());
    await route.fulfill({ status: 200, contentType: "text/html", body: "<p>back at the client</p>" });
  });

  await page.goto(authorize.toString());
  await expect(page).toHaveURL(/\/oauth\/consent\?/);
  await expect(page.getByRole("heading", { name: /^Allow E2E connector .* to use Orbit\?$/ })).toBeVisible();
  await page.getByRole("button", { name: "Allow" }).click();
  await expect(page.getByText("back at the client")).toBeVisible();
  expect(callback!.searchParams.get("state")).toBe("s123");
  const code = callback!.searchParams.get("code")!;

  const tokenRes = await api.post("/api/auth/oauth2/token", {
    form: { grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier, resource: MCP },
  });
  expect(tokenRes.ok(), await tokenRes.text()).toBe(true);
  const tokens = await tokenRes.json();
  expect(tokens.refresh_token).toBeTruthy();

  const listed = await rpc(api, tokens.access_token, "tools/list");
  expect(listed.status).toBe(200);
  const areas = await tool(api, tokens.access_token, "list_areas", {});
  expect(areas.data.map((a: { slug: string }) => a.slug)).toContain("academics");

  // Refresh works (Claude refreshes before expiry).
  const refreshed = await api.post("/api/auth/oauth2/token", {
    form: { grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId, resource: MCP },
  });
  expect(refreshed.ok(), await refreshed.text()).toBe(true);
  const second = await refreshed.json();
  const access2 = second.access_token as string;
  expect(second.refresh_token).not.toBe(tokens.refresh_token); // rotated
  expect((await rpc(api, access2, "tools/list")).status).toBe(200);

  // A wrong-audience or garbage token is refused with the discovery challenge.
  const bad = await api.post(MCP, { headers: { ...HEADERS, authorization: "Bearer not-a-token" }, data: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
  expect(bad.status()).toBe(401);
  expect(bad.headers()["www-authenticate"]).toContain("resource_metadata=");

  // Disconnect in Settings: the remaining access token stops working immediately.
  await page.unroute("http://127.0.0.1:3999/**");
  await page.goto("/settings#claude");
  await page.waitForLoadState("networkidle");
  page.once("dialog", (d) => d.accept());
  await page
    .locator("li", { hasText: "E2E connector" })
    .first()
    .getByRole("button", { name: "Disconnect" })
    .click();
  await expect(page.getByText("Disconnected")).toBeVisible();
  expect((await rpc(api, access2, "tools/list")).status).toBe(403);
  const reuse = await api.post("/api/auth/oauth2/token", {
    form: { grant_type: "refresh_token", refresh_token: second.refresh_token, client_id: clientId, resource: MCP },
  });
  expect(reuse.ok()).toBe(false);
  await api.dispose();
});

test("OAuth: Deny sends the client an access_denied error", async ({ page }) => {
  const req = page.request;
  const redirectUri = "http://127.0.0.1:3999/callback";
  const created = await req.post("/api/auth/oauth2/create-client", {
    headers: { origin: BASE_URL },
    data: { client_name: `E2E deny ${tag()}`, redirect_uris: [redirectUri], token_endpoint_auth_method: "none", application_type: "native" },
  });
  const clientId = (await created.json()).client_id as string;
  const challenge = createHash("sha256").update("v".repeat(50)).digest("base64url");
  let callback: URL | null = null;
  await page.route("http://127.0.0.1:3999/**", async (route) => {
    callback = new URL(route.request().url());
    await route.fulfill({ status: 200, contentType: "text/html", body: "<p>denied page</p>" });
  });
  await page.goto(
    `/api/auth/oauth2/authorize?${new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: "openid",
      state: "s9",
      code_challenge: challenge,
      code_challenge_method: "S256",
      resource: MCP,
    })}`,
  );
  await page.getByRole("button", { name: "Deny" }).click();
  await expect(page.getByText("denied page")).toBeVisible();
  expect(callback!.searchParams.get("error")).toBe("access_denied");
});

test("discovery documents Claude reads", async ({ request }) => {
  const prm = await (await request.get("/.well-known/oauth-protected-resource/api/mcp")).json();
  expect(prm).toMatchObject({ resource: MCP, authorization_servers: [`${BASE_URL}/api/auth`] });
  const as = await (await request.get("/.well-known/oauth-authorization-server/api/auth")).json();
  expect(as.client_id_metadata_document_supported).toBe(true);
  expect(as.token_endpoint_auth_methods_supported).toContain("none");
  expect(as.code_challenge_methods_supported).toEqual(["S256"]);
  expect(as.registration_endpoint).toBeUndefined();
});
