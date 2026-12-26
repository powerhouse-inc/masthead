/** What the page asks has to fit the API, but for what comes later. */
import { createSchema, type SubgraphArgs } from "@powerhousedao/reactor-api";
import type * as GraphQL from "graphql";
import { createRequire } from "node:module";
import { expect, it } from "vitest";
import { MastheadApiSubgraph } from "../../../../subgraphs/masthead-api/index.js";
import * as queries from "./queries.js";

/** The copy that built the schema. Vitest gives `import` another one. */
const { parse, validate } = createRequire(import.meta.url)(
  "graphql",
) as typeof GraphQL;

/** Comes with the publisher and the blog. Once one fits, take it out here. */
const LATER = new Set([
  ...["TAKE_OFF_BLOG", "RETRY", "SKIP", "CONFIRM", "SAVE_LINK"],
  ...["COPY_IMAGE", "OUTSIDE_IMAGE", "TAKE_OVER"],
  "REPLAN_AND_TAKE_OVER",
]);

const subgraph = new MastheadApiSubgraph({} as unknown as SubgraphArgs);
const schema = createSchema([], subgraph.resolvers, subgraph.typeDefs);

it.each(Object.entries(queries))("%s fits the schema", (name, query) => {
  const errors = validate(schema, parse(query)).map(({ message }) => message);
  if (LATER.has(name)) expect(errors).not.toEqual([]);
  else expect(errors).toEqual([]);
});
