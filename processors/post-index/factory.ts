import type {
  DocumentExistence,
  IDocumentIndexer,
  IDocumentView,
} from "@powerhousedao/reactor";
import type {
  IProcessorHostModule,
  ProcessorApp,
  ProcessorFilter,
  ProcessorRecord,
} from "@powerhousedao/reactor-browser";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import type { PHDocumentHeader } from "document-model";
import { introduceFiles } from "../../subgraphs/masthead-api/ai-api/runtime.js";
import { logFailure } from "../../subgraphs/masthead-api/errors.js";
import { withLock } from "../../subgraphs/masthead-api/locks.js";
import { remembered } from "../../subgraphs/masthead-api/permissions/create.js";
import {
  policiesOf,
  sameGrants,
} from "../../subgraphs/masthead-api/permissions/policy.js";
import {
  introduce,
  introduced,
  isEnforcing,
  isIntroduced,
  publicKeyOf,
} from "../../subgraphs/masthead-api/permissions/switchboard.js";
import { introduceAttachments } from "../../subgraphs/masthead-api/publishing/files.js";
import { up } from "./migrations.js";
import { sayOnce, sleep, within } from "./patience.js";
import { PATIENCE, PostIndex, type Patience } from "./processor.js";
import { shareIndex } from "./queries.js";
import type { DB } from "./schema.js";
import { askNote, notedDrive, SYSTEM_DRIVE } from "./system-drive.js";

/** How long the host waits for a start, and with it all that it loads after. */
const HOST_WAIT = 5_000;
/** How long the host has to ask for the noted drive, once the API is there. */
const HEAL_AFTER = 10_000;

/** What stops the last builder from looking after the API's drive itself. */
const HEALING = Symbol.for("masthead.post-index.healing");
const holder = globalThis as { [HEALING]?: () => Promise<void> };

/** Ends what a builder started by itself: the host never heard of it. */
export const stopHealing = async () => {
  await holder[HEALING]?.();
};

export const postIndexFactoryBuilder = (
  module: IProcessorHostModule,
  patience: Partial<Patience & { hostWait: number; healAfter: number }> = {},
) => {
  // A subgraph isn't told the Switchboard's key, and has no client of its own
  // outside a request. The API needs both, and the reactor's own look at the
  // documents and at what hangs under what, which only processors get.
  introduce({
    host: module.host,
    client: module.client,
    relations: module.getReadModel<IDocumentIndexer>("document-indexer"),
    view: module.getReadModel<IDocumentView>("document-view"),
  });
  // To look at the files of a post before they go out.
  introduceAttachments(module.attachments);
  // For what AI makes: it saves files outside a request, too.
  introduceFiles(module.attachments);
  const { hostWait = HOST_WAIT, healAfter = HEAL_AFTER, ...rest } = patience;
  const { limit, first, longest } = { ...PATIENCE, ...rest };

  /** Those that are starting or working. */
  const processors = new Set<PostIndex>();

  /** A processor for a drive, which opens the tables if it is the API's. */
  const begin = (id: string, hasKey: boolean) => {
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
    const view = module.getReadModel<IDocumentView>("document-view");
    const processor = new PostIndex(
      namespace,
      filter,
      module.relationalDb as unknown as IRelationalDb<DB>,
      id,
      {
        documents: view,
        relations: module.getReadModel<IDocumentIndexer>("document-indexer"),
      },
      rest,
    );

    /**
     * Whether the note says that another drive is the one. Before the API is
     * there, the index has only its own note, which can be left from before a
     * restore: it counts while the drive that it names is there.
     */
    const isRefused = async (noted: string | undefined) => {
      if (noted === undefined || noted === id) return false;
      if (introduced().permissions) return true;
      const [there] = await view.exists(
        [noted],
        "LiveOnly" as DocumentExistence,
      );
      return there;
    };

    const openTables = async (): Promise<boolean> => {
      const store = await module.relationalDb.createNamespace<DB>(namespace);
      await up(store);
      // Another drive can look exactly like the API's own. Once it is noted
      // which one that is, no other is even read; before, its state says.
      const noted = await notedDrive(store);
      if (await isRefused(noted)) return false;
      if (noted !== id && !(await looksLikeOurs(module, id))) return false;
      processor.use(store);
      // Starts its sweeps. Nothing in the runtime would have made the tables.
      await processor.initAndUpgrade();
      shareIndex(store);
      return true;
    };

    const open = async (): Promise<boolean> => {
      // The note first: most drives are turned away by it, without waiting in
      // line for the tables. A header without a key asks for no more.
      const query = module.relationalDb.queryNamespace<DB>(namespace);
      const noted = await within(askNote(query), limit);
      if (!hasKey && noted !== id) return false;
      if (await within(isRefused(noted), limit)) return false;
      // One at a time: two that migrate an empty database at once fail on each
      // other, and drives that others made could all be big.
      return withLock(namespace, () => within(openTables(), limit));
    };

    processors.add(processor);
    const refused = () => {
      processors.delete(processor);
      void heal();
    };
    processor.onRefused = refused;
    const started = processor.start(async () => {
      const isOurs = await open();
      if (!isOurs) refused();
      return isOurs;
    });
    return { processor, filter, started };
  };

  // ── when the host has no processor for the API's drive ──────────────────

  let stopped = false;
  /** Asked anew after each wait. */
  const isStopped = () => stopped;
  let own: PostIndex | undefined;
  let healing: Promise<void> | undefined;

  /**
   * The host asks for a processor once, before the API is there, and a no from
   * then stays. So once the API says which drive is its own, one without a
   * processor is looked after here: by sweeps and `lookAgain`, without
   * operations until the Switchboard starts again.
   */
  const lookAfterNoted = async () => {
    await isIntroduced();
    await sleep(healAfter);
    for (let wait = first; !isStopped(); wait = Math.min(wait * 2, longest)) {
      try {
        if (!introduced().permissions) return;
        const noted = await within(remembered(SYSTEM_DRIVE), limit);
        const served = [...processors].some(({ drive }) => drive === noted);
        if (noted === undefined || served || isStopped()) return;
        logFailure(
          "The index had no processor for the API's drive",
          "It looks after itself now. Restart the Switchboard, so that it hears of changes again.",
        );
        own = begin(noted, true).processor;
        return;
      } catch (error) {
        sayOnce("The index couldn't ask for the API's drive", error);
        await sleep(wait);
      }
    }
  };
  const heal = () =>
    (healing ??= lookAfterNoted().finally(() => {
      healing = undefined;
    }));

  void stopHealing();
  holder[HEALING] = async () => {
    stopped = true;
    await own?.onDisconnect();
  };
  void heal();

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
    const key = publicKeyOf(module.host.key);
    if (x !== undefined && (x !== key.x || y !== key.y)) return [];

    const { processor, filter, started } = begin(id, x !== undefined);
    void started.then(async () => {
      if (processor.isDormant() || own?.drive !== id) return;
      // The host has brought its own after all, which hears of every change.
      const ended = own;
      own = undefined;
      processors.delete(ended);
      await ended.onDisconnect();
    });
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
    | {
        global: { name?: string };
        auth?: { version?: number; creator?: string; grants?: [] };
      }
    | undefined;
  const { key } = module.host!;
  return (
    state?.global.name === SYSTEM_DRIVE &&
    (isEnforcing()
      ? state.auth?.creator === key &&
        policiesOf(driveDocumentType, key).some(({ grants }) =>
          sameGrants(state.auth?.grants ?? [], grants),
        )
      : !state.auth?.version)
  );
}
