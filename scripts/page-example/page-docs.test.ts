/**
 * `docs/page-api.md` is what the page is built from: its GraphQL has to fit the
 * schema, and nothing may be left out.
 */
import { createSchema, type SubgraphArgs } from "@powerhousedao/reactor-api";
import type * as GraphQL from "graphql";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { emptyNewsroom } from "../../editors/masthead/dev/sample.js";
import { SEND, ROOM } from "./page.js";
import { MastheadApiSubgraph } from "../../subgraphs/masthead-api/index.js";
import {
  DISCUSS,
  EDIT_POSTS,
  WRITE_POST,
} from "../../subgraphs/masthead-api/permissions/policy.js";

/** The copy that built the schema. Vitest gives `import` another one. */
const { getNamedType, isObjectType, parse, validate } = createRequire(
  import.meta.url,
)("graphql") as typeof GraphQL;

const project = join(import.meta.dirname, "../..");
const api = join(project, "subgraphs/masthead-api");
const docs = readFileSync(join(project, "docs/page-api.md"), "utf8");
const subgraph = new MastheadApiSubgraph({} as unknown as SubgraphArgs);
const schema = createSchema([], subgraph.resolvers, subgraph.typeDefs);
/** The blocks of this kind: `graphql`, or `graphql later`. */
const examples = (kind: string) =>
  [...docs.matchAll(/```([a-z ]+)\n([\s\S]*?)```/g)].flatMap(
    ([, its, source]) => (its === kind ? [source] : []),
  );

it("has examples that fit the schema, and so does the example page", () => {
  const all = examples("graphql");
  expect(all.length).toBeGreaterThan(8);
  for (const source of [...all, ROOM, SEND]) {
    expect(validate(schema, parse(source))).toEqual([]);
  }
});

it("asks for everything that a room has", () => {
  const [query] = examples("graphql");
  const room = schema.getQueryType()?.getFields().mastheadRoom;
  const visit = (type: GraphQL.GraphQLOutputType) => {
    const named = getNamedType(type);
    if (!isObjectType(named)) return;
    for (const field of Object.values(named.getFields())) {
      expect(query).toMatch(new RegExp(`\\b${field.name}\\b`));
      visit(field.type);
    }
  };
  visit(room!.type);
});

it("marks what comes later for as long as it isn't there", () => {
  const later = examples("graphql later");
  expect(later.length).toBeGreaterThan(0);
  for (const source of later) {
    // Once this fails: the example fits now, so take "later" away.
    expect(validate(schema, parse(source))).not.toEqual([]);
  }
});

it("has a row for each action of the app", () => {
  const actions = docs.slice(docs.indexOf("\n## Actions"));
  for (const name of Object.keys(emptyNewsroom().snapshot().actions)) {
    expect(actions, name).toMatch(new RegExp(`^\\|.*\`${name}\``, "m"));
  }
});

it("says what to name with each thing that people do to a post", () => {
  const names = docs.slice(
    docs.indexOf("### What to name"),
    docs.indexOf("### `CONFLICT`"),
  );
  for (const type of [...WRITE_POST, ...DISCUSS, ...EDIT_POSTS]) {
    expect(names, type).toContain(`\`${type}\``);
  }
});

it("names every mutation, here or with the AI", () => {
  const ai = readFileSync(join(project, "docs/ai-api.md"), "utf8");
  const mutations = Object.keys(schema.getMutationType()?.getFields() ?? {});
  for (const name of mutations) {
    // Only whoever runs the Switchboard needs it.
    if (name === "mastheadProtectDrive") continue;
    expect(name.startsWith("mastheadAi") ? ai : docs, name).toContain(name);
  }
});

it("has every code that the API answers with", () => {
  const files = (folder: string): string[] =>
    readdirSync(join(api, folder), {
      withFileTypes: true,
    }).flatMap((entry) => {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) return entry.name === "ai" ? [] : files(path);
      const isCode = /(?<!\.test)\.ts$/.test(path) && !path.includes("testing");
      return isCode ? [path] : [];
    });
  const codes = new Set<string>();
  for (const file of files(".")) {
    const code = readFileSync(join(api, file), "utf8");
    for (const [, name] of code.matchAll(/problem\(\s*"([A-Z_]+)"/g)) {
      if (!name.startsWith("AI_")) codes.add(name);
    }
  }
  expect(codes.size).toBeGreaterThan(30);
  const errors = docs.slice(docs.indexOf("\n## Errors"));
  for (const name of codes) expect(errors, name).toContain(`\`${name}\``);
});
