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
import type { PublishInput } from "../../integrations/types.js";
import {
  allWorkflows,
  findDocument,
} from "../../subgraphs/masthead-api/engine/documents.js";
import { createEngine } from "../../subgraphs/masthead-api/engine/engine.js";
import {
  relationalSealKeys,
  setSealKeys,
} from "../../subgraphs/masthead-api/engine/seal-store.js";
import {
  relationalTries,
  setTries,
} from "../../subgraphs/masthead-api/engine/tries.js";

interface Order {
  what: "send" | "outcome" | "pins" | "ids";
  channelId: string;
  deliveryId: string;
  input: Omit<PublishInput, "deliveryId">;
  since: string;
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
    }
  }
}
