import { expect, test } from "./fixtures";

test("Settings starts the Google Calendar connect flow with offline access + PKCE", async ({ page }) => {
  await page.goto("/settings");
  const connect = page.getByRole("link", { name: "Connect Google Calendar" });
  await expect(connect).toBeVisible();

  expect(await connect.getAttribute("href")).toBe("/api/google/connect");

  // Never actually reach Google: read where the redirect would send us.
  const response = await page.request.get("/api/google/connect", { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  const target = new URL(response.headers()["location"]!);
  expect(target.origin).toBe("https://accounts.google.com");
  expect(response.headers()["set-cookie"]).toMatch(/orbit_google_oauth=.*HttpOnly/i);

  const params = target.searchParams;
  expect(params.get("client_id")).toBe("e2e-integration.apps.googleusercontent.com");
  expect(params.get("redirect_uri")).toBe("http://localhost:3100/api/google/callback");
  expect(params.get("access_type")).toBe("offline");
  expect(params.get("prompt")).toContain("consent");
  expect(params.get("code_challenge_method")).toBe("S256");
  expect(params.get("scope")).toContain("https://www.googleapis.com/auth/calendar.events");
  expect(params.get("state")).toBeTruthy();
});

test("a callback without a matching state is rejected", async ({ page }) => {
  await page.goto("/api/google/callback?code=fake&state=forged");
  await expect(page).toHaveURL(/\/settings/);
  await expect(page.getByText(/took too long or came from another tab/)).toBeVisible();
  await expect(page).not.toHaveURL(/google=/);
});

test("cancelling on Google's screen says so", async ({ page }) => {
  await page.goto("/api/google/callback?error=access_denied");
  await expect(page.getByText("Connection cancelled on Google's screen.")).toBeVisible();
});
