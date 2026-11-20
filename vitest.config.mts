import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` throws outside a React Server environment; tests are server code.
      "server-only": fileURLToPath(new URL("./tests/server-only.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts"],
    // Files load in parallel (PGlite + migrations each); on a busy laptop first imports and
    // setup can take far longer than the 5 s / 10 s defaults.
    testTimeout: 20_000,
    // Each service-test file starts its own in-memory Postgres (PGlite, WASM); too many
    // starting at once occasionally aborts one. Four at a time is reliable and still quick.
    maxWorkers: 4,
    hookTimeout: 120_000,
  },
});
