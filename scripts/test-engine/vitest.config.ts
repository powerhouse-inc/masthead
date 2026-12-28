import { defineConfig } from "vitest/config";

/** For `pnpm test:engine` only. It takes some minutes. */
export default defineConfig({
  test: {
    globals: true,
    // `page.real.ts` has a command of its own: `pnpm test:page`.
    include: ["engine", "claims"].map(
      (name) => `scripts/test-engine/${name}.real.ts`,
    ),
    // Both use the same ports, and one of them measures.
    fileParallelism: false,
    // What they print is a part of the result, also for an agent.
    silent: false,
    // The tests go on from each other.
    bail: 1,
    testTimeout: 180_000,
    hookTimeout: 600_000,
  },
});
