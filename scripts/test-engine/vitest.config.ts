import { defineConfig } from "vitest/config";

/** For `pnpm test:engine` only. It takes some minutes. */
export default defineConfig({
  test: {
    globals: true,
    include: ["scripts/test-engine/engine.real.ts"],
    // The tests go on from each other.
    bail: 1,
    testTimeout: 180_000,
    hookTimeout: 600_000,
  },
});
