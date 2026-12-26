/**
 * The models that Masthead may use, and the one that a publication does use.
 */
import type { Client } from "./client.js";
import { defaultFor } from "./defaults.js";
import type { AiDeps, Environment } from "./deps.js";
import { GOOD_MODELS } from "./documented.js";
import type { LastLists, NamedModel } from "./last-lists.js";
import { maxPrice, type ModelOf, type OptionsOf } from "./max-price.js";
import { MODEL_LISTS, type Loaded } from "./model-lists.js";
import { modelTooDear, noList, notOffered } from "./problems.js";
import type { Kind } from "./tables.js";
import type { TooDear } from "./too-dear.js";

export {
  maxPrice,
  type ImageModel,
  type ModelOf,
  type OptionsOf,
  type TextModel,
  type VideoModel,
} from "./max-price.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

type List = Loaded<ModelOf<Kind>>;

export type Models = ReturnType<typeof createModels>;

export function createModels(
  {
    now,
    settings,
    tooDear,
    lastLists,
    log,
  }: Pick<AiDeps, "now" | "settings" | "log"> & {
    tooDear: Pick<TooDear, "blockedFor">;
    lastLists: LastLists;
  },
  client: Client,
  env: Environment = process.env,
) {
  interface Kept {
    from: number;
    until: number;
    list: Promise<List>;
  }
  const cache = new Map<Kind, Kept>();
  const reading = new Map<Kind, Promise<List>>();

  /** Asks the service, so only for somebody who wants to use or choose one. */
  async function load(kind: Kind): Promise<List> {
    const list = await MODEL_LISTS[kind](client);
    try {
      await lastLists.save(kind, list);
    } catch {
      // The list is there, and that is what somebody waits for.
      log(`The list of ${kind} models couldn't be kept`);
    }
    return list;
  }

  /** Keeps a list for an hour, or for a minute if it has holes. */
  function keep(kind: Kind, list: Promise<List>) {
    const from = now().getTime();
    const kept: Kept = { from, until: from + HOUR, list };
    cache.set(kind, kept);
    list.then(
      ({ isWhole }) => {
        if (!isWhole) kept.until = from + MINUTE;
      },
      () => {
        if (cache.get(kind) === kept) cache.delete(kind);
      },
    );
    return list;
  }

  function listOf(kind: Kind): Promise<List> {
    const kept = cache.get(kind);
    if (kept && kept.until > now().getTime()) return kept.list;
    return keep(kind, load(kind));
  }

  /** The list as it is now. If it can't be read, the one that is kept stays. */
  function readAgain(kind: Kind): Promise<List> {
    const kept = cache.get(kind);
    if (kept && kept.from > now().getTime() - MINUTE) return kept.list;
    let list = reading.get(kind);
    if (!list) {
      list = load(kind)
        .then((loaded) => keep(kind, Promise.resolve(loaded)))
        .finally(() => reading.delete(kind));
      reading.set(kind, list);
    }
    return list;
  }

  /**
   * The models to choose from. Those whose providers keep nothing come first,
   * and each part has the newest first, as OpenRouter lists them. Those that
   * cost more than their price list says are left out.
   */
  async function offered<K extends Kind>(
    kind: K,
    publicationId?: string,
  ): Promise<ModelOf<K>[]> {
    const [{ models }, blocked] = await Promise.all([
      listOf(kind),
      tooDear.blockedFor(kind, publicationId),
    ]);
    return models
      .filter(({ id }) => !blocked.has(id))
      .toSorted(
        (a, b) => Number(a.providerMayKeep) - Number(b.providerMayKeep),
      ) as ModelOf<K>[];
  }

  /**
   * The model that a publication uses, by this list: its own choice, or the
   * default. One that isn't offered any more is an error, never a switch to
   * another.
   */
  async function pick<T extends NamedModel>(
    kind: Kind,
    publicationId: string,
    { models, isWhole }: Loaded<T>,
  ): Promise<T> {
    const own = (await settings(publicationId))[`${kind}Model`]?.trim();
    const id = own || defaultFor(kind, env);
    const blocked = await tooDear.blockedFor(kind, publicationId);
    if (blocked.has(id)) {
      const others = [defaultFor(kind, env), ...GOOD_MODELS[kind]];
      const usable = new Set(models.map((one) => one.id));
      throw modelTooDear(
        id,
        others.find((one) => usable.has(one) && !blocked.has(one)),
      );
    }
    const found = models.find((one) => one.id === id);
    if (found) return found;
    // It may be the one whose prices couldn't be read just now.
    throw isWhole ? notOffered(kind, id, !own) : noList();
  }

  return {
    offered,

    /** The model that a publication uses, for somebody who uses it now. */
    async chosen<K extends Kind>(
      kind: K,
      publicationId: string,
    ): Promise<ModelOf<K>> {
      const list = await listOf(kind);
      return (await pick(kind, publicationId, list)) as ModelOf<K>;
    },

    /**
     * The same by the last list there was, for whoever only shows it: it asks
     * nobody outside. Undefined if there was never one, or if it lacks the model
     * and is too old to count: the service may offer it again by now.
     */
    async lastKnown(
      kind: Kind,
      publicationId: string,
    ): Promise<NamedModel | undefined> {
      const list = await lastLists.read(kind);
      if (!list) return undefined;
      try {
        return await pick(kind, publicationId, list);
      } catch (error) {
        const isGone =
          (error as { extensions?: { code?: unknown } }).extensions?.code ===
          "AI_MODEL_GONE";
        if (!list.isOld || !isGone) throw error;
        return undefined;
      }
    },

    /**
     * The most that a call can cost by the list as it is now, or null. Throws
     * if the list can't be read.
     */
    async priceNow<K extends Kind>(
      kind: K,
      id: string,
      options: OptionsOf<K>,
    ): Promise<number | null> {
      const { models, isWhole } = await readAgain(kind);
      const model = models.find((one) => one.id === id);
      if (model) return maxPrice(kind, model as ModelOf<K>, options);
      if (!isWhole) throw noList();
      return null;
    },
  };
}
