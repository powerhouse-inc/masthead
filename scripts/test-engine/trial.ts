/**
 * Goes into the copy that `pnpm test:engine` runs, and nowhere else. It uses the
 * engine as the publisher does: from a timer, with no request and nobody signed
 * in. What to do arrives as files, and the results leave as files.
 */
import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import {
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { Publication } from "../../document-models/publication/index.js";
import type { PublishInput } from "../../integrations/types.js";
import { sealOf, type Sealed } from "../../pieces/shared/seal.js";
import {
  allWorkflows,
  findDocument,
} from "../../subgraphs/masthead-api/engine/documents.js";
import { createEngine } from "../../subgraphs/masthead-api/engine/engine.js";
import { tell } from "../../subgraphs/masthead-api/engine/runtime.js";
import {
  relationalSealKeys,
  sealKeys,
  setSealKeys,
} from "../../subgraphs/masthead-api/engine/seal-store.js";
import {
  relationalTries,
  setTries,
} from "../../subgraphs/masthead-api/engine/tries.js";
import { payloadOf } from "../../subgraphs/masthead-api/engine/workflows.js";
import {
  serverOperations,
  type Policy,
} from "../../subgraphs/masthead-api/permissions/policy.js";
import { switchboard } from "../../subgraphs/masthead-api/permissions/switchboard.js";
import type { Copy } from "../../subgraphs/masthead-api/publishing/copies.js";
import { ledgerOf } from "../../subgraphs/masthead-api/publishing/runtime.js";

interface Order {
  what:
    | "send"
    | "outcome"
    | "pins"
    | "ids"
    | "loseKey"
    | "loseChannel"
    | "post"
    | "sealed"
    | "fireWithSealOf";
  channelId: string;
  deliveryId: string;
  input: Omit<PublishInput, "deliveryId">;
  since: string;
  /** For `post` and `sealed`. */
  postId: string;
  /** For `loseChannel`. */
  publicationId: string;
  /** For `fireWithSealOf`: how old the seal is. */
  minutes: number;
}

export class EngineTrialSubgraph extends Subgraph {
  static override readonly subgraphName = "engine-trial";

  /** A subgraph has to have a query. */
  static override getSchema(
    schema: SchemaBuilder<EngineTrialSubgraph>,
  ): readonly SubgraphSchemaEntry<EngineTrialSubgraph>[] {
    return [
      schema.query("engineTrial", { type: ph.Boolean(), resolve: () => true }),
    ];
  }

  private readonly folder = process.env.MASTHEAD_TRIAL_FOLDER ?? "";
  private readonly engine = createEngine(this);

  override onSetup(): Promise<void> {
    setSealKeys(relationalSealKeys(this.relationalDb));
    setTries(relationalTries(this.relationalDb));
    setInterval(() => {
      for (const name of readdirSync(this.folder)) {
        if (!name.endsWith(".order.json")) continue;
        const file = `${this.folder}/${name}`;
        const order = JSON.parse(readFileSync(file, "utf8")) as Order;
        rmSync(file);
        this.carryOut(order).then(
          (result) => this.answer(file, { result }),
          (error: Error) => this.answer(file, { error: error.name }),
        );
      }
    }, 100);
    return Promise.resolve();
  }

  private answer(file: string, answer: object) {
    // In one step, so that nobody reads half of it.
    writeFileSync(`${file}.tmp`, JSON.stringify(answer));
    renameSync(`${file}.tmp`, file.replace(".order.", ".answer."));
  }

  private async carryOut(order: Order): Promise<unknown> {
    const { channelId, deliveryId, input, since } = order;
    switch (order.what) {
      case "send":
        return this.engine.send(channelId, deliveryId, input);
      case "outcome":
        return this.engine.outcome(channelId, deliveryId, new Date(since));
      case "pins":
        return (await allWorkflows()).map(({ state }) => ({
          channelId: state.global.channelId,
          version: state.global.published?.steps[0].pieceVersion,
          operations: serverOperations(state.auth as unknown as Policy),
        }));
      case "ids": {
        const workflow = await findDocument("workflow", channelId);
        const connection = await findDocument("connection", channelId);
        return {
          workflowId: workflow?.header.id,
          connectionId: connection?.header.id,
          driveId: workflow?.state.global.driveId,
        };
      }
      case "post":
        return (await switchboard().client.read.get(order.postId)).state;
      case "sealed": {
        // What the place gets, with the content of the images in its text.
        const ledger = ledgerOf(this);
        const [newest] = (await ledger.copiesOf(order.postId, 1)).filter(
          ({ channel_id }) => channel_id === channelId,
        );
        const { markdown, images } = JSON.parse(newest.copy) as Copy;
        const files = await Promise.all(
          images.map(({ name }) => ledger.file(name ?? "")),
        );
        return { markdown, images: files.map((file) => file?.data) };
      }
      case "loseKey":
        return sealKeys().remove(channelId);
      case "loseChannel": {
        // As a version of Masthead did that only removed it.
        const { write } = switchboard().client;
        const { removeChannel } = Publication.actions;
        const handle = await write.execute(order.publicationId, "main", [
          removeChannel({ id: channelId }),
        ]);
        return (await handle.readable).job.result?.allApplied;
      }
      case "fireWithSealOf": {
        const workflow = await findDocument("workflow", channelId);
        const connectionId = workflow?.state.global.steps[0].connectionId ?? "";
        const key = (await sealKeys().get(channelId)) ?? "";
        const payload = payloadOf({ ...input, deliveryId });
        const issuedAt = Date.now() - order.minutes * 60_000;
        const seal = sealOf(key, connectionId, payload as Sealed, issuedAt);
        return tell(this, "fire", {
          workflowId: workflow?.header.id,
          payload: { ...payload, sealConnectionId: connectionId, seal },
        });
      }
    }
  }
}
