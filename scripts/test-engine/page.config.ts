import { defineConfig } from "vitest/config";

/** For `pnpm test:page` only. It takes a minute or two. */
export default defineConfig({
  test: {
    globals: true,
    include: ["scripts/test-engine/page.real.ts"],
    // The tests go on from each other.
    bail: 1,
    testTimeout: 60_000,
    hookTimeout: 600_000,
  },
});
