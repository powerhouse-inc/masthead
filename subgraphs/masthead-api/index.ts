/**
 * The masthead-api subgraph. This file only wires things together: the queries
 * and mutations of each area are in that area's file.
 */
import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { checksIdentity } from "./access.js";
import { withPlainErrors } from "./errors.js";
import { publicationEntries } from "./publications.js";
import { MastheadFeatures } from "./schema.js";

export class MastheadApiSubgraph extends Subgraph {
  static override readonly subgraphName = "masthead-api";

  static override getSchema(
    builder: SchemaBuilder<MastheadApiSubgraph>,
  ): readonly SubgraphSchemaEntry<MastheadApiSubgraph>[] {
    const schema = withPlainErrors(builder);
    return [
      schema.query("mastheadFeatures", {
        description: "What this Switchboard can do.",
        type: ph.ref(MastheadFeatures, { required: true }),
        resolve: ({ subgraph }) => ({
          checksIdentity: checksIdentity(subgraph),
        }),
      }),
      ...publicationEntries(schema),
    ];
  }
}
