import type { IDocumentIndexer, IDocumentView } from "@powerhousedao/reactor";
import type {
  IProcessorHostModule,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import type { PHDocumentHeader } from "document-model";
import { remembered } from "../../subgraphs/masthead-api/permissions/create.js";
import {
  drivePolicy,
  sameGrants,
} from "../../subgraphs/masthead-api/permissions/policy.js";
import {
  introduce,
  introduced,
} from "../../subgraphs/masthead-api/permissions/switchboard.js";
import { PostIndex } from "./processor.js";
import { shareIndex } from "./queries.js";
import type { DB } from "./schema.js";

/** The name of the API's own drive, and what it is noted as: `systemDrive`. */
const SYSTEM_DRIVE = "masthead-system";

export const postIndexFactoryBuilder: ProcessorFactoryBuilder = (
  module: IProcessorHostModule,
) => {
  // A subgraph isn't told the Switchboard's key, and has no client of its own
  // outside a request. The API needs both.
  introduce({ host: module.host, client: module.client });

  return async (driveHeader: PHDocumentHeader) => {
    // The host calls this for every drive, and every drive's processor would
    // receive the same operations. One is enough.
    if (!(await isSystemDrive(module, driveHeader))) return [];

    const namespace = PostIndex.getNamespace(driveHeader.id);
    const store = await module.relationalDb.createNamespace<DB>(namespace);

    // An omitted field matches every value. Only `documentId` honours "*".
    // Scope "document" carries the first state, deletions and, on drives, what
    // is put in them.
    const filter: ProcessorFilter = {
      branch: ["main"],
      documentId: ["*"],
      documentType: [
        "masthead/post",
        "masthead/publication",
        "powerhouse/document-drive",
      ],
      scope: ["global", "document"],
    };

    const processor = new PostIndex(namespace, filter, store, driveHeader.id, {
      documents: module.getReadModel<IDocumentView>("document-view"),
      relations: module.getReadModel<IDocumentIndexer>("document-indexer"),
    });

    // Run the processor's migrations. Nothing in the runtime calls this, so
    // without it the first write hits a database with no tables.
    await processor.initAndUpgrade();
    shareIndex(store);

    return [
      {
        processor,
        filter,
        // Every operation, without state: the processor reads what is there
        // now. "collapse" keeps the last one of a drive only, and would lose
        // what else was put in it.
        replayState: "operations",
      },
    ];
  };
};

/**
 * Whether this is the drive that `systemDrive` made. The processor must not wait
 * for the API, which the Switchboard loads later, so until the API has noted
 * which drive it is, anything that looks exactly like it counts too. That only
 * costs work: the index is the same one, and no drive's deletion drops it.
 */
async function isSystemDrive(
  module: IProcessorHostModule,
  { id, documentType }: PHDocumentHeader,
): Promise<boolean> {
  const { host } = module;
  if (!host || documentType !== driveDocumentType) return false;
  const view = module.getReadModel<IDocumentView>("document-view");
  const drive = (await view.getMany([id])).at(0);
  const state = drive?.state as unknown as
    | { global: { name?: string }; auth?: { creator?: string; grants?: [] } }
    | undefined;
  if (
    state?.global.name !== SYSTEM_DRIVE ||
    state.auth?.creator !== host.key ||
    !sameGrants(state.auth.grants ?? [], drivePolicy(host.key).grants)
  ) {
    return false;
  }
  if (!introduced().permissions) return true;
  const noted = await remembered(SYSTEM_DRIVE);
  return noted === undefined || noted === id;
}
