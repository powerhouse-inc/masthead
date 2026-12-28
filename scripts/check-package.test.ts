import { describe, expect, it } from "vitest";
import { exportProblems, pathProblem, textProblem } from "./check-package.js";

describe("what the package must not hold", () => {
  it.each([
    "dist/node/index.mjs.map",
    "dist/types/lib/text.test.d.ts",
    "dist/types/document-models/post/v1/tests/review.d.ts",
    "dist/types/editors/masthead/dev/sample.d.ts",
    "dist/types/subgraphs/masthead-api/testing.d.ts",
    "dist/types/subgraphs/masthead-api/testing-reactor.d.ts",
    "dist/types/pieces/shared/platforms-testing.d.ts",
    "dist/browser/stand-in-sign-in.js",
    ".env.local",
    ".ph/.renown.json",
  ])("refuses the file %s", (path) => {
    expect(pathProblem(path)).toBeTruthy();
  });

  it.each([
    "package.json",
    "dist/node/pieces/dev/index.mjs",
    "dist/types/pieces/dev/index.d.ts",
    "dist/browser/editors/masthead/editor.js",
    "dist/types/editors/masthead/lib/standing.d.ts",
  ])("takes the file %s", (path) => {
    expect(pathProblem(path)).toBeUndefined();
  });

  it.each([
    'from "/home/somebody/project/a.js"',
    "/Users/somebody/project/a.js",
    "C:\\Users\\somebody\\a.js",
    `key: "sk-or-v1-${"a1".repeat(32)}"`,
    `key: "sk-proj-${"a1".repeat(24)}"`,
    `"ghp_${"a1".repeat(18)}"`,
    "-----BEGIN PRIVATE KEY-----\nMIIE",
  ])("refuses the text %s", (text) => {
    expect(textProblem(text)).toBeTruthy();
  });

  it.each([
    'placeholder: "sk-or-…"',
    'href: "/home/"',
    ".task-list-item-with-a-very-long-class-name-indeed{}",
    'if (!key.startsWith("-----BEGIN PRIVATE KEY-----")) return;',
  ])("takes the text %s", (text) => {
    expect(textProblem(text)).toBeUndefined();
  });
});

it("names each export that has no file", () => {
  const exports = {
    ".": { types: "./dist/index.d.ts", node: "./dist/node/index.mjs" },
    "./editors/*": "./dist/editors/*/editor.js",
    "./scalars": { node: "./dist/node/scalars/index.mjs" },
    "./pieces/*": "./dist/pieces/*/index.mjs",
  };
  const paths = [
    "dist/index.d.ts",
    "dist/node/index.mjs",
    "dist/editors/post/editor.js",
  ];
  expect(exportProblems(exports, paths)).toEqual([
    "./scalars: no file ./dist/node/scalars/index.mjs",
    "./pieces/*: no file ./dist/pieces/*/index.mjs",
  ]);
});
