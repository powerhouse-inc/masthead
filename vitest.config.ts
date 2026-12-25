import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  // The tsconfig's paths, e.g. document-models/*, which tests import.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    // Those on a real reactor take a second, and many more on a busy computer.
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // .superpowers has the code of trials, which runs in copies of the project,
    // and .claude other checkouts of it.
    exclude: [...configDefaults.exclude, ".superpowers/**", ".claude/**"],
    coverage: {
      provider: "v8",
      include: [
        "document-models/**/src/reducers/**",
        "document-models/**/v*/modules/**",
        "document-models/post/*.ts",
        "document-models/**/shared/**",
        "lib/**",
      ],
      thresholds: {
        lines: 95,
        branches: 95,
        functions: 95,
        statements: 95,
      },
    },
  },
});
