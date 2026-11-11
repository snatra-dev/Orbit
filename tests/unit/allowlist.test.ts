import { describe, expect, it } from "vitest";
import { isAllowedEmail, parseAllowedEmails } from "@/lib/allowlist";

describe("parseAllowedEmails", () => {
  it("splits, trims, lowercases and de-duplicates", () => {
    expect(parseAllowedEmails(" A@x.com, b@y.com ,a@X.com,, ")).toEqual(["a@x.com", "b@y.com"]);
  });

  it("returns an empty list for missing input", () => {
    expect(parseAllowedEmails(undefined)).toEqual([]);
    expect(parseAllowedEmails("")).toEqual([]);
  });
});

describe("isAllowedEmail", () => {
  const allowed = parseAllowedEmails("me@college.ac.in,me@gmail.com");

  it("accepts listed addresses regardless of case or padding", () => {
    expect(isAllowedEmail("Me@Gmail.com ", allowed)).toBe(true);
    expect(isAllowedEmail("me@college.ac.in", allowed)).toBe(true);
  });

  it("rejects everything else", () => {
    expect(isAllowedEmail("someone@gmail.com", allowed)).toBe(false);
    expect(isAllowedEmail("me@gmail.com.evil.io", allowed)).toBe(false);
    expect(isAllowedEmail("", allowed)).toBe(false);
    expect(isAllowedEmail(null, allowed)).toBe(false);
  });

  it("fails closed when the allowlist is empty", () => {
    expect(isAllowedEmail("me@gmail.com", [])).toBe(false);
  });
});
