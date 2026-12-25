import type { IDocumentIndexer, IDocumentView } from "@powerhousedao/reactor";
import type {
  IProcessorHostModule,
  ProcessorApp,
  ProcessorFilter,
  ProcessorRecord,
} from "@powerhousedao/reactor-browser";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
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
import { sleep, within } from "./patience.js";
import { PATIENCE, PostIndex, type Patience } from "./processor.js";
import { shareIndex } from "./queries.js";
import type { DB } from "./schema.js";
import { askNote, notedDrive, SYSTEM_DRIVE } from "./system-drive.js";

/** How long the host waits for a start, and with it all that it loads after. */
const HOST_WAIT = 5_000;

export const postIndexFactoryBuilder = (
  module: IProcessorHostModule,
  patience: Partial<Patience & { hostWait: number }> = {},
) => {
  // A subgraph isn't told the Switchboard's key, and has no client of its own
  // outside a request. The API needs both.
  introduce({ host: module.host, client: module.client });
  const { hostWait = HOST_WAIT, ...rest } = patience;
  const { limit } = { ...PATIENCE, ...rest };

  return async (
    driveHeader: PHDocumentHeader,
    _app?: ProcessorApp,
  ): Promise<ProcessorRecord[]> => {
    const { id, documentType } = driveHeader;
    if (!module.host || documentType !== driveDocumentType) return [];
    // The host calls this for every drive, and every drive's processor would
    // receive the same operations. One is enough, and for any other drive
    // nothing is made or loaded. A header that the host couldn't read carries
    // no key: then only the note can tell.
    const { x, y } = driveHeader.sig.publicKey;
    const own = publicKeyOf(module.host.key);
    if (x !== undefined && (x !== own.x || y !== own.y)) return [];

    const namespace = PostIndex.getNamespace(id);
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
    const processor = new PostIndex(
      namespace,
      filter,
      module.relationalDb as unknown as IRelationalDb<DB>,
      id,
      {
        documents: module.getReadModel<IDocumentView>("document-view"),
        relations: module.getReadModel<IDocumentIndexer>("document-indexer"),
      },
      rest,
    );

    /** Opens the tables, if the drive is the API's own. */
    const open = async (): Promise<boolean> => {
      if (x === undefined) {
        const query = module.relationalDb.queryNamespace<DB>(namespace);
        if ((await askNote(query)) !== id) return false;
      }
      const store = await module.relationalDb.createNamespace<DB>(namespace);
      await up(store);
      // Another drive can look exactly like the API's own. Once it is noted
      // which one that is, no other is even read; before, its state says.
      const noted = await notedDrive(store);
      const isOurs =
        noted === undefined ? await looksLikeOurs(module, id) : noted === id;
      if (!isOurs) return false;
      processor.use(store);
      // Starts its sweeps. Nothing in the runtime would have made the tables.
      await processor.initAndUpgrade();
      shareIndex(store);
      return true;
    };

    // One at a time: two that migrate an empty database at once fail on each
    // other, and drives that others made could all be big.
    const started = processor.start(() =>
      withLock(namespace, () => within(open(), limit)),
    );
    await Promise.race([started, sleep(hostWait)]);
    if (processor.isDormant()) return [];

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
