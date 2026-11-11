import { describe, expect, it } from "vitest";
import { parseEnv } from "@/lib/env";

const valid = {
  DATABASE_URL: "postgresql://postgres.abc:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres",
  BETTER_AUTH_SECRET: "x".repeat(44),
  BETTER_AUTH_URL: "http://localhost:3000",
  GOOGLE_CLIENT_ID: "id.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "secret",
  ALLOWED_EMAILS: "Me@Gmail.com, me@college.ac.in",
};

describe("parseEnv", () => {
  it("accepts a complete environment and normalises the allowlist", () => {
    const env = parseEnv(valid);
    expect(env.ALLOWED_EMAILS).toEqual(["me@gmail.com", "me@college.ac.in"]);
  });

  it("names every missing or invalid variable", () => {
    expect(() =>
      parseEnv({ ...valid, DATABASE_URL: undefined, BETTER_AUTH_SECRET: "short" }),
    ).toThrowError(/DATABASE_URL[\s\S]*BETTER_AUTH_SECRET/);
  });

  it("rejects an empty or malformed allowlist", () => {
    expect(() => parseEnv({ ...valid, ALLOWED_EMAILS: " , " })).toThrowError(/ALLOWED_EMAILS/);
    expect(() => parseEnv({ ...valid, ALLOWED_EMAILS: "not-an-email" })).toThrowError(
      /ALLOWED_EMAILS/,
    );
  });

  it("rejects a non-Postgres database URL", () => {
    expect(() => parseEnv({ ...valid, DATABASE_URL: "https://example.com" })).toThrowError(
      /DATABASE_URL/,
    );
  });
});
