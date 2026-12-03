import { describe, expect, it } from "vitest";
import { hasSeparateGmailClient, oauthClient } from "@/server/services/google";

// env() is read once per test file, so this file sets up the "Gmail has its own project" case.
Object.assign(process.env, {
  DATABASE_URL: "postgres://test:test@localhost:5432/test",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "https://orbit.example/",
  GOOGLE_CLIENT_ID: "sign-in",
  GOOGLE_CLIENT_SECRET: "secret",
  ALLOWED_EMAILS: "me@example.com",
  GOOGLE_INTEGRATION_CLIENT_ID: "integration",
  GOOGLE_INTEGRATION_CLIENT_SECRET: "integration-secret",
  GOOGLE_GMAIL_CLIENT_ID: "college-gmail",
  GOOGLE_GMAIL_CLIENT_SECRET: "college-gmail-secret",
  ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
});

describe("Google OAuth clients", () => {
  it("uses the Gmail project for Gmail and the integration project for Calendar", () => {
    expect(hasSeparateGmailClient()).toBe(true);
    expect(oauthClient("gmail")).toEqual({
      clientId: "college-gmail",
      clientSecret: "college-gmail-secret",
      redirectUri: "https://orbit.example/api/google/callback",
    });
    expect(oauthClient("calendar").clientId).toBe("integration");
    expect(oauthClient().clientId).toBe("integration");
  });
});
