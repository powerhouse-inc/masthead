import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { missingImports } from "./check-build-imports.js";

describe("the check of the build's imports", () => {
  const dist = mkdtempSync(join(tmpdir(), "masthead-build-"));
  afterAll(() => rmSync(dist, { recursive: true }));

  const missing = (code: string) => {
    mkdirSync(join(dist, "node"), { recursive: true });
    writeFileSync(join(dist, "node", "index.mjs"), code);
    return [
      ...missingImports(dist, {
        name: "@me/app",
        dependencies: { zod: "^4" },
        peerDependencies: { "@host/api": "1" },
      }).keys(),
    ];
  };

  it.each([
    ['import { a } from "left";', ["left"]],
    ['import "left/deep.js";', ["left"]],
    ['export * from "@scope/left/deep";', ["@scope/left"]],
    ['export { a } from "left";', ["left"]],
    ['const later = () => import("left");', ["left"]],
  ])("finds %s", (code, expected) => {
    expect(missing(code)).toEqual(expected);
  });

  it("knows what is offered, built in, or only a text", () => {
    expect(
      missing(`
        import { z } from "zod/v4";
        import "@host/api";
        import "@me/app/manifest";
        import { join } from "node:path";
        import "fs";
        import "./other.mjs";
        const text = 'import "left"';
      `),
    ).toEqual([]);
  });
});
