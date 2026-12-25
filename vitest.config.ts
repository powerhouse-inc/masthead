import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  // The tsconfig's paths, e.g. document-models/*, which tests import.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    // .superpowers has the code of trials, which runs in copies of the project.
    exclude: [...configDefaults.exclude, ".superpowers/**"],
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
