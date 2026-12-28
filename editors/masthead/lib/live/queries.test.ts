/** What the page asks has to fit the API. */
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

const subgraph = new MastheadApiSubgraph({} as unknown as SubgraphArgs);
const schema = createSchema([], subgraph.resolvers, subgraph.typeDefs);

it.each(Object.entries(queries))("%s fits the schema", (_, query) => {
  const errors = validate(schema, parse(query)).map(({ message }) => message);
  expect(errors).toEqual([]);
});
