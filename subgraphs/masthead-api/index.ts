/**
 * The masthead-api subgraph. This file only wires things together: the queries
 * and mutations of each area are in that area's file.
 */
import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { keepAcceptedIn } from "./accepted.js";
import { aiEntries, startAiApi, stopAiApi } from "./ai-api/index.js";
import { channelEntries } from "./channels.js";
import { doorEntries } from "./door.js";
import { connectionEntries, prepareChannels } from "./engine/connections.js";
import { relationalSealKeys, setSealKeys } from "./engine/seal-store.js";
import { relationalTries, setTries } from "./engine/tries.js";
import { logFailure, withPlainErrors } from "./errors.js";
import { memberEntries } from "./members.js";
import { enforcement, withEnforcement } from "./permissions/enforcement.js";
import { introduce } from "./permissions/switchboard.js";
import { postEntries } from "./posts.js";
import { publicationEntries } from "./publications.js";
import { imageEntries } from "./publishing/image-api.js";
import { deliveryEntries } from "./publishing/people.js";
import {
  beginPublishing,
  startCopying,
  stopCopying,
  stopPublishing,
} from "./publishing/runtime.js";
import { scheduleEntries } from "./schedule.js";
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
      ...postEntries(schema),
      ...doorEntries(schema),
      ...scheduleEntries(schema),
      ...connectionEntries(schema),
      ...deliveryEntries(schema),
      ...imageEntries(schema),
      ...aiEntries(schema),
    ];
  }

  override onSetup(): Promise<void> {
    introduce({
      authorization: this.authorizationService,
      permissions: this.documentPermissionService,
    });
    keepAcceptedIn(this.relationalDb);
    // Each channel's seal key and what was sent, in the API's own database.
    setSealKeys(relationalSealKeys(this.relationalDb));
    setTries(relationalTries(this.relationalDb));
    // Not waited for: the Switchboard serves other things, too.
    start()
      .then(async () => {
        // Nothing goes out where the roles aren't enforced.
        const isReady = (await enforcement()).ok;
        if (isReady && !this.isOver) {
          startCopying(this);
          await beginPublishing(this);
        }
        await prepareChannels(this);
      })
      .catch((error: unknown) => logFailure("The start failed", error));
    startAiApi(this);
    return Promise.resolve();
  }

  private isOver = false;

  override async onDisconnect(): Promise<void> {
    this.isOver = true;
    stopCopying();
    await Promise.all([stopPublishing(), stopAiApi()]);
  }
}
