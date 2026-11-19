import type { NextConfig } from "next";

// Cache Components is deliberately off: every page is per-user and dynamic,
// so the caching model would only add ceremony. See CLAUDE.md → Key decisions.
// Tailwind runs through PostCSS (postcss.config.mjs).
const nextConfig: NextConfig = {};

export default nextConfig;
