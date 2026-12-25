import { globSync, readFileSync } from "node:fs";
import type { Piece } from "@powerhousedao/pieces-framework";
import manifest from "../package.json" with { type: "json" };
import { modules } from "../integrations/registry.js";
import { pieces } from "./index.js";

/** The modules that send through one of our pieces. */
const sending = modules.flatMap(({ id, delivery }) =>
  delivery.kind === "piece" ? [{ id, delivery }] : [],
);

describe("the pieces of this package", () => {
  it("each belong to a module", () => {
    expect(pieces.map(({ name }) => name).sort()).toEqual(
      sending.map(({ delivery }) => delivery.pieceName).sort(),
    );
  });

  it.each(sending)(
    "$id: the pinned piece has the action, once, and in this version",
    async ({ id, delivery }) => {
      const entry = pieces.find(({ name }) => name === delivery.pieceName);
      expect(entry?.entry).toBe(`dist/node/pieces/${id}/index.mjs`);
      expect(delivery.pieceVersion).toBe(manifest.version);

      const module = (await import(
        /* @vite-ignore */ new URL(`./${id}/index.ts`, import.meta.url).href
      )) as { default: Piece };
      const actions = module.default.actions();
      expect(Object.keys(actions)).toEqual([delivery.actionName]);
      expect(actions[delivery.actionName]).toMatchObject({
        defaultRetry: { maxAttempts: 1 },
      });
    },
  );

  it.each(sending)(
    "$id: its tests are those every piece must pass",
    ({ id }) => {
      const tests = readFileSync(`pieces/${id}/${id}.test.ts`, "utf8");
      expect(tests).toMatch(/^ {2}testsOfPublishing\(\{/m);
      expect(tests).toMatch(/^ {2}testsOfConnection\(\{/m);
    },
  );

  const sources = (folder: string) =>
    globSync(`${folder}/**/*.ts`)
      .filter((path) => !/\.test\.ts$|testing\.ts$/.test(path))
      .map((path) => ({ path, source: readFileSync(path, "utf8") }));

  // The framework's client switches certificate checks off, and `fetch` can
  // send a POST twice.
  it.each(sources("pieces"))(
    "$path sends its requests with shared/http.ts only",
    ({ source }) => {
      expect(source).not.toMatch(
        /pieces-framework\/common|pieces-common|\bfetch\(/,
      );
    },
  );

  it.each(sources("integrations"))(
    "$path loads in the browser, without the pieces",
    ({ source }) => {
      expect(source).not.toMatch(/from "[^"]*(?:pieces\/|pieces-framework)/);
    },
  );
});
