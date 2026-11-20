/**
 * Small fixed-window rate limiter for the endpoints reachable without a session (MCP, cron,
 * webhooks, notification buttons, the Google connect start). In memory, per server instance:
 * on Vercel that's best-effort (instances come and go), which is fine for a one-person app
 * whose endpoints all authenticate anyway; it stops a single client hammering one instance.
 */

type Bucket = { start: number; count: number };
const buckets = new Map<string, Bucket>();
const MAX_KEYS = 5000;

export type RateLimitResult = { ok: true } | { ok: false; retryAfterSeconds: number };

export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): RateLimitResult {
  const bucket = buckets.get(key);
  if (!bucket || now - bucket.start >= windowMs) {
    if (buckets.size >= MAX_KEYS) {
      // Drop expired buckets; if still full, the oldest one.
      for (const [k, b] of buckets) if (now - b.start >= windowMs) buckets.delete(k);
      if (buckets.size >= MAX_KEYS) buckets.delete(buckets.keys().next().value!);
    }
    buckets.set(key, { start: now, count: 1 });
    return { ok: true };
  }
  bucket.count++;
  if (bucket.count <= limit) return { ok: true };
  return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((bucket.start + windowMs - now) / 1000)) };
}

/** The caller's IP as Vercel reports it (first x-forwarded-for entry); "local" otherwise. */
export function clientIp(headers: Headers): string {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || "local";
}

export function tooManyRequests(retryAfterSeconds: number): Response {
  return Response.json(
    { error: "rate_limited", error_description: "Too many requests. Try again shortly." },
    { status: 429, headers: { "retry-after": String(retryAfterSeconds) } },
  );
}

/** Convenience: limit by route + IP; returns a 429 Response, or null to continue. */
export function limitRequest(request: Request, route: string, limit: number, windowMs = 60_000): Response | null {
  const result = rateLimit(`${route}:${clientIp(request.headers)}`, limit, windowMs);
  return result.ok ? null : tooManyRequests(result.retryAfterSeconds);
}

/** Tests only. */
export function resetRateLimits() {
  buckets.clear();
}
