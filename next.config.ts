import type { NextConfig } from "next";

// Cache Components is deliberately off: every page is per-user and dynamic,
// so the caching model would only add ceremony. See CLAUDE.md → Key decisions.
// Tailwind runs through PostCSS (postcss.config.mjs).

/**
 * Security headers on every response (Phase 8). No script-src CSP: Next.js's inline
 * bootstrap scripts would need per-request nonces, which forces every page dynamic in a
 * way that fights the framework; React's escaping + no dangerouslySetInnerHTML + an
 * all-server-side data layer cover the XSS surface instead.
 */
const securityHeaders = [
  // Never framed (clickjacking), and no plugins / base-tag tricks.
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  // Browsers ignore this over plain http (local dev); on Vercel it pins https for a year.
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
