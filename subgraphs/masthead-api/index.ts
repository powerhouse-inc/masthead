/**
 * The masthead-api subgraph. This file only wires things together: the queries
 * and mutations of each area are in that area's file.
 */
import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { aiEntries, startAiApi, stopAiApi } from "./ai-api/index.js";
import { channelEntries } from "./channels.js";
import { logFailure, withPlainErrors } from "./errors.js";
import { memberEntries } from "./members.js";
import { withEnforcement } from "./permissions/enforcement.js";
import { introduce } from "./permissions/switchboard.js";
import { publicationEntries } from "./publications.js";
import { settingsEntries } from "./settings.js";
import { slotEntries } from "./slots.js";
import { start } from "./start.js";
import { statusEntries } from "./status.js";

export class MastheadApiSubgraph extends Subgraph {
  static override readonly subgraphName = "masthead-api";

  static override getSchema(
    builder: SchemaBuilder<MastheadApiSubgraph>,
  ): readonly SubgraphSchemaEntry<MastheadApiSubgraph>[] {
    const plain = withPlainErrors(builder);
    const schema = withEnforcement(plain);
    return [
      ...statusEntries(plain),
      ...publicationEntries(schema),
      ...memberEntries(schema),
      ...settingsEntries(schema),
      ...slotEntries(schema),
      ...channelEntries(schema),
      ...aiEntries(schema),
    ];
  }

  override onSetup(): Promise<void> {
    introduce({
      authorization: this.authorizationService,
      permissions: this.documentPermissionService,
    });
    // Not waited for: the Switchboard serves other things, too.
    start().catch((error: unknown) => logFailure("The start failed", error));
    startAiApi(this);
    return Promise.resolve();
  }

  override onDisconnect(): Promise<void> {
    return stopAiApi();
  }
}
