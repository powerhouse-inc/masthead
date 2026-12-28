/**
 * Goes into the copy that `claims.real.ts` runs, and nowhere else, in place of
 * `trial.ts`. It answers whoever asks, so it must never be in a package.
 */
import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { groupDocumentType, ph } from "document-model";
import { checkHistory } from "../../subgraphs/masthead-api/permissions/audit.js";
import { switchboard } from "../../subgraphs/masthead-api/permissions/switchboard.js";

const TEXT = ph.String({ required: true });

export class ClaimsTrialSubgraph extends Subgraph {
  static override readonly subgraphName = "claims-trial";

  /** Each answers with JSON. */
  static override getSchema(
    schema: SchemaBuilder<ClaimsTrialSubgraph>,
  ): readonly SubgraphSchemaEntry<ClaimsTrialSubgraph>[] {
    return [
      // Stands in for the workflow triggers, which show new documents to people
      // who may not read them: Powerhouse's, up to 6.3.9 at least.
      schema.query("trialGroups", {
        type: TEXT,
        resolve: async () => {
          const { read } = switchboard().client;
          const all = { cursor: "0", limit: 1000 };
          const type = groupDocumentType;
          const { results } = await read.find({ type }, undefined, all);
          return JSON.stringify(
            results.map(({ header, state }) => ({ header, state })),
          );
        },
      }),
      schema.query("trialDocument", {
        type: TEXT,
        args: { id: TEXT },
        resolve: async ({ args }) => {
          const { header, state } = await switchboard().view.get(args.id);
          return JSON.stringify({ revision: header.revision, state });
        },
      }),
      schema.query("trialHistory", {
        type: TEXT,
        args: { postId: TEXT, publicationId: TEXT },
        resolve: async ({ args }) =>
          JSON.stringify(await checkHistory(args.postId, args.publicationId)),
      }),
    ];
  }
}
