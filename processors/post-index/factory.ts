import type { IDocumentIndexer, IDocumentView } from "@powerhousedao/reactor";
import type {
  IProcessorHostModule,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import type { PHDocumentHeader } from "document-model";
import { withLock } from "../../subgraphs/masthead-api/locks.js";
import {
  drivePolicy,
  sameGrants,
} from "../../subgraphs/masthead-api/permissions/policy.js";
import {
  introduce,
  publicKeyOf,
} from "../../subgraphs/masthead-api/permissions/switchboard.js";
import { up } from "./migrations.js";
import { patiently } from "./patience.js";
import { PostIndex } from "./processor.js";
import { shareIndex } from "./queries.js";
import type { DB } from "./schema.js";
import { notedDrive, SYSTEM_DRIVE } from "./system-drive.js";

export const postIndexFactoryBuilder: ProcessorFactoryBuilder = (
  module: IProcessorHostModule,
) => {
  // A subgraph isn't told the Switchboard's key, and has no client of its own
  // outside a request. The API needs both.
  introduce({ host: module.host, client: module.client });

  return async (driveHeader: PHDocumentHeader) => {
    // The host calls this for every drive, and every drive's processor would
    // receive the same operations. One is enough, and for any other drive
    // nothing is made or loaded.
    if (!mayBeOurs(module, driveHeader)) return [];

    const namespace = PostIndex.getNamespace(driveHeader.id);
    // One at a time: two that migrate an empty database at once fail on each
    // other, and a drive whose factory fails has no index until a restart.
    const store = await withLock(namespace, () =>
      patiently(async () => {
        const opened = await module.relationalDb.createNamespace<DB>(namespace);
        await up(opened);
        return opened;
      }),
    );
    // Another drive can look exactly like the API's own. Once it is noted which
    // one that is, no other is even read; before, the drive's state says.
    const noted = await patiently(() => notedDrive(store));
    const isOurs =
      noted === undefined
        ? await patiently(() => looksLikeOurs(module, driveHeader.id))
        : noted === driveHeader.id;
    if (!isOurs) return [];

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

    // Starts its sweeps. The tables are there: nothing in the runtime would
    // have made them.
    await withLock(namespace, () => processor.initAndUpgrade());
    shareIndex(store);

    return [
      {
        processor,
        filter,
        // No backlog at first: the host would read all of it, strangers'
        // documents too, and run out of memory on big ones. The sweep finds
        // what is there by the marks. After that, what was missed comes here.
        startFrom: "current",
        // Every operation, without state: the processor reads what is there
        // now. "collapse" keeps the last one of a drive only, and would lose
        // what else was put in it.
        replayState: "operations",
      },
    ];
  };
};

/**
 * Whether the drive can be the API's own, told by its header alone: a drive
 * that the API makes carries the Switchboard's key there. A drive of Connect
 * carries none.
 */
function mayBeOurs(
  { host }: IProcessorHostModule,
  { documentType, sig }: PHDocumentHeader,
): boolean {
  if (!host || documentType !== driveDocumentType) return false;
  const own = publicKeyOf(host.key);
  const { x, y } = sig.publicKey;
  return x === own.x && y === own.y;
}

/**
 * Whether the drive has the name, creator and grants that `systemDrive` gives
 * its own. Anybody can copy those: `notedDrive` says which one it is.
 */
async function looksLikeOurs(
  module: IProcessorHostModule,
  id: string,
): Promise<boolean> {
  const view = module.getReadModel<IDocumentView>("document-view");
  const drive = (await view.getMany([id])).at(0);
  const state = drive?.state as unknown as
    | { global: { name?: string }; auth?: { creator?: string; grants?: [] } }
    | undefined;
  const { key } = module.host!;
  return (
    state?.global.name === SYSTEM_DRIVE &&
    state.auth?.creator === key &&
    sameGrants(state.auth.grants ?? [], drivePolicy(key).grants)
  );
}
