/**
 * The publisher and its timer, once for the Switchboard, with what they need of
 * it. Everything else calls `wake` after it has changed what may go out.
 */
import type { BaseSubgraph } from "@powerhousedao/reactor-api";
import { createHash } from "node:crypto";
import { within } from "../../../processors/post-index/patience.js";
import { sharedIndex } from "../../../processors/post-index/queries.js";
import { takenBy } from "../claims.js";
import { createEngine } from "../engine/engine.js";
import { sealKeys } from "../engine/seal-store.js";
import { logFailure, problem } from "../errors.js";
import { checkHistory } from "../permissions/audit.js";
import { enforcement } from "../permissions/enforcement.js";
import { postTables } from "../post-tables.js";
import { blogPlace } from "./blog.js";
import { fetchImage, getFile, lookAtFile } from "./files.js";
import { createCleaner, type Cleaner } from "./image-cleanup.js";
import {
  createCopier,
  MOST_AT_ONCE,
  type Copier,
  type CopierParts,
} from "./images.js";
import { relationalLedger, type Ledger, type Row } from "./ledger.js";
import { createPublisher, type PublisherParts } from "./publisher.js";
import { createScheduler, type Scheduler } from "./scheduler.js";
import { settleSwap, settleSwaps } from "./swaps.js";
import { readPost } from "./step.js";
import { publishingTables } from "./tables.js";
import { createTurns, type InTurn } from "./turns.js";

export type Host = Pick<
  BaseSubgraph,
  "graphqlManager" | "relationalDb" | "http"
>;

const sleep = (ms: number) =>
  new Promise<void>((go) => {
    setTimeout(go, ms).unref();
  });

export const ledgerOf = ({
  relationalDb,
}: Pick<Host, "relationalDb">): Ledger =>
  relationalLedger(() => publishingTables(relationalDb));

/** Where the files of sealed copies are served. Task 8b adds the route. */
export const mediaBaseOf = ({ http }: Pick<Host, "http">): string =>
  `${http.baseUrl}/media`;

/** What the publisher works with on a Switchboard. */
export function partsOf(host: Host): PublisherParts {
  const posts = () => postTables(host);
  const files = { lookAtFile, sleep };
  return {
    ledger: ledgerOf(host),
    engine: createEngine(host),
    blog: blogPlace,
    async connectionOf(channelId) {
      // Every new connection has another key, which itself stays where it is.
      const key = await sealKeys().get(channelId);
      return key && createHash("sha256").update(key).digest("hex");
    },
    mediaBase: () => mediaBaseOf(host),
    getFile: (wanted, postId) => getFile(wanted, postId, files),
    checkHistory,
    addressTakenBy: async (publicationId, value, postId) =>
      takenBy(await posts(), { publicationId, kind: "slug", value, postId }),
    settleSwap: async (postId, publication) =>
      settleSwap(await posts(), postId, publication),
    sleep,
  };
}

const KEY = Symbol.for("masthead.publishing");
const IMAGES = Symbol.for("masthead.images");
const CLEANER = Symbol.for("masthead.image-cleaner");
const TURNS = Symbol.for("masthead.image-turns");
/** Kept on `globalThis`, so that a reload of the code ends the old one. */
const holder = globalThis as {
  [KEY]?: Scheduler;
  [IMAGES]?: Copier;
  [CLEANER]?: Cleaner;
  [TURNS]?: InTurn;
};

/**
 * Begins to copy images from other servers for posts in review. It sends
 * nothing, so it goes on while publishing is turned off.
 */
export function startCopying(
  host: Pick<Host, "relationalDb">,
  parts: CopierParts = {
    ...{ ledger: ledgerOf(host), fetchImage, sleep },
    // What an older one still fetches counts, too.
    inTurn: (holder[TURNS] ??= createTurns(MOST_AT_ONCE)),
  },
): Copier {
  stopCopying();
  const cleaner = createCleaner({ ledger: ledgerOf(host), readPost, sleep });
  holder[CLEANER] = cleaner;
  cleaner.start();
  const copier = createCopier(parts);
  holder[IMAGES] = copier;
  copier.start();
  return copier;
}

export function stopCopying(): void {
  holder[CLEANER]?.stop();
  holder[CLEANER] = undefined;
  holder[IMAGES]?.stop();
  holder[IMAGES] = undefined;
}

/**
 * Copies what the post still wants, now instead of at the next sweep. Nothing
 * waits for it.
 */
export function copyImages(postId: string): void {
  void holder[IMAGES]?.copy(postId);
}

/** Whoever sets it wants publishing to be off, also if it is misspelt. */
const SWITCH = "MASTHEAD_PUBLISHING";
const ON = ["", "on", "true", "1", "yes"];

/**
 * Whether whoever runs the Switchboard has turned publishing off. It isn't in
 * the database, so that a backup that is restored can't turn it on again.
 */
export const isTurnedOff = (): boolean =>
  !ON.includes((process.env[SWITCH] ?? "").trim().toLowerCase());

const TURNED_OFF = `Publishing is turned off on this Switchboard with ${SWITCH}, so nothing goes out or is sent again. Whoever runs it takes the setting away, and restarts it.`;

/** Refuses what would send something. */
export function requireTurnedOn(): void {
  if (isTurnedOff()) throw problem("PUBLISHING_OFF", TURNED_OFF);
}

/** For the start: begins to publish, unless that is turned off. */
export async function beginPublishing(
  host: Host,
  parts?: PublisherParts,
): Promise<Scheduler | undefined> {
  if (!isTurnedOff()) return startPublishing(host, parts);
  await stopPublishing();
  logFailure("Nothing is published", TURNED_OFF);
  return undefined;
}

/** Starts it. Call this only once enforcement is confirmed. */
export async function startPublishing(
  host: Host,
  parts: PublisherParts = partsOf(host),
): Promise<Scheduler> {
  await holder[KEY]?.stop();
  // What an older one still has in line doesn't go any more.
  const isOn = () => holder[KEY] === scheduler && !isTurnedOff();
  const scheduler: Scheduler = createScheduler({
    publisher: createPublisher(parts, isOn),
    index: sharedIndex,
    settleSwaps: async () => settleSwaps(await postTables(host)),
    isAllowed: async () => (await enforcement()).ok,
    sleep,
  });
  holder[KEY] = scheduler;
  scheduler.start();
  return scheduler;
}

/** Ends the timer. What is on its way is asked for after the next start. */
export async function stopPublishing(): Promise<void> {
  const scheduler = holder[KEY];
  holder[KEY] = undefined;
  await scheduler?.stop();
}

/**
 * Has the publisher look at the post at once instead of at the next round. Call
 * it after a write, and never while holding a lock. Nothing waits for it.
 */
export function wake(postId: string): void {
  void holder[KEY]?.wake(postId);
}

/** So long, a person waits for an answer about an earlier send. */
const ANSWER_LIMIT = 5000;

/**
 * Whether an earlier send of the post to this channel can still arrive, for the
 * person who decides about it. If nobody can say, the publisher asks once more
 * before it sends anything.
 */
export const isStillGoing = async (row: Row): Promise<boolean> => {
  const asked = holder[KEY]?.isStillGoing(row) ?? Promise.resolve(false);
  return within(asked, ANSWER_LIMIT).catch(() => false);
};

/** Whether posts go out by themselves, and what may keep them from it. */
export const publishingState = (): { isOn: boolean; troubles: string[] } => ({
  isOn: holder[KEY]?.isRunning() ?? false,
  troubles: isTurnedOff() ? [TURNED_OFF] : (holder[KEY]?.troubles() ?? []),
});
