import { beforeEach, describe, expect, it } from "vitest";
import { clientIp, limitRequest, rateLimit, resetRateLimits } from "@/lib/rate-limit";

beforeEach(() => resetRateLimits());

describe("rateLimit", () => {
  it("allows up to the limit per window, then says when to retry", () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 3; i++) expect(rateLimit("k", 3, 60_000, t0 + i)).toEqual({ ok: true });
    expect(rateLimit("k", 3, 60_000, t0 + 10_000)).toEqual({ ok: false, retryAfterSeconds: 50 });
    expect(rateLimit("other", 3, 60_000, t0 + 10_000)).toEqual({ ok: true });
    expect(rateLimit("k", 3, 60_000, t0 + 60_000)).toEqual({ ok: true }); // new window
  });

  it("keys by the first forwarded IP and answers 429 with Retry-After", async () => {
    const req = (ip: string) => new Request("https://x/api/mcp", { headers: { "x-forwarded-for": `${ip}, 10.0.0.1` } });
    expect(clientIp(req("1.2.3.4").headers)).toBe("1.2.3.4");
    expect(clientIp(new Request("https://x").headers)).toBe("local");
    expect(limitRequest(req("1.2.3.4"), "mcp", 1)).toBeNull();
    const blocked = limitRequest(req("1.2.3.4"), "mcp", 1)!;
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("60");
    expect(limitRequest(req("5.6.7.8"), "mcp", 1)).toBeNull();
  });
});
