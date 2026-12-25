/**
 * The masthead-api subgraph. Codegen writes this file once and never
 * regenerates it.
 */
import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { MastheadApiExample } from "./schema.js";

export class MastheadApiSubgraph extends Subgraph {
  static override readonly subgraphName = "masthead-api";

  static override getSchema(
    schema: SchemaBuilder<MastheadApiSubgraph>,
  ): readonly SubgraphSchemaEntry<MastheadApiSubgraph>[] {
    return [
      schema.query("mastheadApiExample", {
        args: { driveId: ph.String({ required: true }) },
        type: ph.ref(MastheadApiExample, { required: true }),
        resolve: ({ args }) => ({ driveId: args.driveId, message: "example" }),
      }),
    ];
  }
}
