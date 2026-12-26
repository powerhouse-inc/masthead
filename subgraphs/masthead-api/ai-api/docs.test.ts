/**
 * `docs/ai-api.md` is what the page is built from: its GraphQL has to fit the
 * schema, with the types of all arguments.
 */
import { createSchema, type SubgraphArgs } from "@powerhousedao/reactor-api";
import type * as GraphQL from "graphql";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { MastheadApiSubgraph } from "../index.js";

/** The copy that built the schema. Vitest gives `import` another one. */
const { getNamedType, parse, validate } = createRequire(import.meta.url)(
  "graphql",
) as typeof GraphQL;

const docs = readFileSync(
  new URL("../../../docs/ai-api.md", import.meta.url),
  "utf8",
);
const subgraph = new MastheadApiSubgraph({} as unknown as SubgraphArgs);
const schema = createSchema([], subgraph.resolvers, subgraph.typeDefs);

const examples = [...docs.matchAll(/```graphql\n([\s\S]*?)```/g)].map(
  ([, source]) => source,
);

it("has examples for text, images, video and files, which all fit", () => {
  for (const name of [
    "mastheadAiDraft(",
    "mastheadAiImagePrompt(",
    "mastheadAiImages(",
    "mastheadAiVideo(",
    "mastheadAiFile(",
  ]) {
    expect(examples.join("\n")).toContain(name);
  }
  for (const source of examples) {
    expect(validate(schema, parse(source))).toEqual([]);
  }
});

it("gives every call of the AI with the types of its arguments", () => {
  const roots = [schema.getQueryType(), schema.getMutationType()];
  for (const root of roots) {
    for (const [name, field] of Object.entries(root?.getFields() ?? {})) {
      if (!name.startsWith("mastheadAi")) continue;
      const args = field.args
        .filter((arg) => arg.name !== "driveId" && arg.name !== "request")
        .map((arg) => `${arg.name}: ${String(arg.type)}`);
      const row = docs
        .split("\n")
        // The formatter pads the cells.
        .find((line) => new RegExp(`^\\| \`${name}\` +\\|`).test(line));
      expect(row, `a row for ${name}`).toBeDefined();
      for (const arg of args) expect(row, name).toContain(`\`${arg}\``);
      expect(getNamedType(field.type).name).toBeTruthy();
    }
  }
});

it("says of every call whether it is a query or a mutation", () => {
  for (const [kind, root] of [
    ["query", schema.getQueryType()],
    ["mutation", schema.getMutationType()],
  ] as const) {
    for (const name of Object.keys(root?.getFields() ?? {})) {
      if (!name.startsWith("mastheadAi")) continue;
      const row = docs
        .split("\n")
        .find((line) => new RegExp(`^\\| \`${name}\` +\\|`).test(line));
      // The answer's cell begins with it.
      expect(row, name).toMatch(new RegExp(`\\| ${kind}[,:]`));
    }
  }
  expect(docs).toContain("`mastheadFeatures { ai aiMissing }` (query)");
});
