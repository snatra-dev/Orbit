import type { NextConfig } from "next";

// Cache Components is deliberately off: every page is per-user and dynamic,
// so the caching model would only add ceremony. See CLAUDE.md → Key decisions.
const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
