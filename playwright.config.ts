import { defineConfig, devices } from "@playwright/test";
import { BASE_URL } from "./e2e/env";

/**
 * Smoke tests. They start their own throwaway database + dev server (e2e/server.ts), so
 * they need no .env.local, Supabase or Google. Stop any other `next dev` in this folder
 * first (two dev servers can't share `.next`).
 */
export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testIgnore: /mobile\.spec\.ts/ },
    { name: "phone", use: { ...devices["Pixel 7"] }, testMatch: /mobile\.spec\.ts/ },
  ],
  webServer: {
    command: "npx tsx e2e/server.ts",
    url: `${BASE_URL}/sign-in`,
    reuseExistingServer: false,
    timeout: 240_000,
    stdout: "pipe",
  },
});
