/**
 * What a change of a publication's key does to the videos being made: one that
 * was started with another key can't be asked about any more. It is given up,
 * and counts at its highest price.
 */
import { giveUp } from "../ai/jobs.js";
import { VIDEO } from "../ai/problems.js";
import { aiHasChanged } from "../room/facts.js";
import type { Runtime } from "./runtime.js";
import { open } from "./secrets.js";
import { createSharedLock, type SharedLock } from "./shared-lock.js";

/** Kept on `globalThis`, so that a reload of the code doesn't drop it. */
const KEY = Symbol.for("masthead.ai.key-locks");
const global = globalThis as { [KEY]?: SharedLock };
const locks = (global[KEY] ??= createSharedLock());

/**
 * Held while a video is started, beside other starts. A change of the key takes
 * it alone, so that no video starts with the old key and is overlooked.
 */
export const whileStarting = <T>(
  publicationId: string,
  task: () => Promise<T>,
) => locks.shared(publicationId, task);

/** The videos being made, each with whether it runs on an own key. */
const running = ({ kit }: Runtime, publicationId: string) =>
  kit.db
    .selectFrom("jobs")
    .innerJoin("spends", "spends.id", "jobs.spend_id")
    .select(["jobs.id", "jobs.spend_id", "jobs.state", "spends.own"])
    .where("jobs.publication_id", "=", publicationId)
    .where("jobs.state", "in", ["STARTING", "RUNNING"])
    .execute();

/** The own key as it is stored, if there is one that can be read. */
async function ownKey({ db, env }: Runtime, publicationId: string) {
  const row = await db
    .selectFrom("keys")
    .selectAll()
    .where("publication_id", "=", publicationId)
    .executeTakeFirst();
  if (!row) return undefined;
  try {
    return open(row, publicationId, env);
  } catch {
    // It may be the one that is entered again.
    return undefined;
  }
}

/**
 * Which of those would be lost if this became the own key, or if it were
 * removed, for `null`.
 */
async function lostBy(
  runtime: Runtime,
  publicationId: string,
  key: string | null,
) {
  const old = await ownKey(runtime, publicationId);
  const jobs = await running(runtime, publicationId);
  return jobs.filter((job) => {
    if (key === null) return job.own;
    return !job.own || (old !== undefined && old !== key);
  });
}

/** How many videos a change would cost, to say before it is made. */
export async function videosAtStake(
  runtime: Runtime,
  publicationId: string,
  /** Elsewhere no own key is used, so none can be saved. */
  takesOwnKey: boolean,
) {
  const jobs = await running(runtime, publicationId);
  return {
    // Any key that isn't the one in use.
    videosLostOnNewKey: takesOwnKey ? jobs.length : 0,
    videosLostOnKeyRemoval: jobs.filter((job) => job.own).length,
  };
}

/** Changes the key with `store`, and gives up what that costs. */
export function changeKey(
  runtime: Runtime,
  publicationId: string,
  key: string | null,
  store: () => Promise<unknown>,
): Promise<void> {
  return locks.alone(publicationId, async () => {
    const lost = await lostBy(runtime, publicationId, key);
    try {
      await store();
      for (const job of lost) {
        await giveUp(runtime.kit, job, VIDEO.keyChanged);
      }
    } finally {
      aiHasChanged(publicationId);
    }
  });
}
