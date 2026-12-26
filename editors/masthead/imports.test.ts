import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJECT = join(HERE, "../..");

/** The source file that a relative import names, if it is one. */
function sourceOf(from: string, name: string): string | undefined {
  const path = join(dirname(from), name).replace(/\.js$/, "");
  return [`${path}.ts`, `${path}.tsx`].find((file) => existsSync(file));
}

/** Everything that these files import, and what that imports, and so on. */
function reachedFrom(...entries: string[]): string[] {
  const found = new Set<string>();
  const visit = (file: string) => {
    if (found.has(file)) return;
    found.add(file);
    const code = readFileSync(file, "utf8").replace(/import type [^;]+;/g, "");
    for (const [, name] of code.matchAll(
      /(?:from|import)\s*\(?\s*"(\.[^"]+)"/g,
    )) {
      const source = sourceOf(file, name);
      if (source) visit(source);
    }
  };
  for (const entry of entries) visit(join(HERE, entry));
  return [...found].map((file) => relative(PROJECT, file));
}

describe("what the package ships of the app", () => {
  const shipped = reachedFrom("module.ts", "editor.tsx");

  it("is the app", () => {
    expect(shipped).toContain("editors/masthead/App.tsx");
    expect(shipped).toContain("editors/masthead/views/desk/Desk.tsx");
  });

  it("is neither the sample nor the newsroom in memory", () => {
    // Not DEV, whose module has a folder of that name.
    const sample = shipped.filter((file) =>
      /^editors\/.*(?:\/dev\/|\/memory-)/.test(file),
    );
    expect(sample).toEqual([]);
  });

  it("is nothing that only a server can run", () => {
    const server = shipped.filter((file) => /^(pieces|subgraphs)\//.test(file));
    expect(server).toEqual([]);
    // The previews share the steps of the pieces, which run on Node.
    expect(shipped).toContain("lib/sent/mailchimp.ts");
    const onNode = shipped.filter((file) =>
      /from "node:|\bBuffer\b/.test(readFileSync(join(PROJECT, file), "utf8")),
    );
    expect(onNode).toEqual([]);
  });
});

describe("what Connect's page holds of the processor", () => {
  it("isn't the server's library, or `pnpm connect` doesn't start", () => {
    // Connect runs none of it, but its dev server bundles all that is imported.
    const files = reachedFrom("../../processors/post-index/index.ts");
    expect(files).toContain("subgraphs/masthead-api/errors.ts");
    const importing = files.filter((file) => {
      const code = readFileSync(join(PROJECT, file), "utf8");
      return /from "@powerhousedao\/reactor-api"/.test(
        code.replace(/import type [^;]+;/g, ""),
      );
    });
    expect(importing).toEqual([]);
  });
});
