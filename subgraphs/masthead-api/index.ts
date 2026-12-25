/**
 * The masthead-api subgraph. This file only wires things together: the queries
 * and mutations of each area are in that area's file.
 */
import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { channelEntries } from "./channels.js";
import { withPlainErrors } from "./errors.js";
import { memberEntries } from "./members.js";
import { settingsEntries } from "./settings.js";
import { setUpEntries } from "./setup.js";
import { slotEntries } from "./slots.js";

export class MastheadApiSubgraph extends Subgraph {
  static override readonly subgraphName = "masthead-api";

  static override getSchema(
    builder: SchemaBuilder<MastheadApiSubgraph>,
  ): readonly SubgraphSchemaEntry<MastheadApiSubgraph>[] {
    const schema = withPlainErrors(builder);
    return [
      ...setUpEntries(schema),
      ...memberEntries(schema),
      ...settingsEntries(schema),
      ...slotEntries(schema),
      ...channelEntries(schema),
    ];
  }
}
