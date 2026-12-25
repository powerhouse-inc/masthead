/**
 * The models that Masthead may use, and the one that a publication does use.
 */
import type { Client } from "./client.js";
import type { AiDeps, Environment } from "./deps.js";
import type { ModelOf } from "./max-price.js";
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

const DEFAULTS: Record<Kind, { setting: string; model: string }> = {
  text: { setting: "MASTHEAD_AI_MODEL", model: "anthropic/claude-sonnet-5.6" },
  image: {
    setting: "MASTHEAD_IMAGE_MODEL",
    // As good as Google's, whose highest price is $1.99, and its provider
    // keeps nothing. Most of the others with zero retention are behind.
    model: "microsoft/mai-image-2.7",
  },
  video: {
    setting: "MASTHEAD_VIDEO_MODEL",
    model: "bytedance/seedance-2.6-flash",
  },
};

type List = Loaded<ModelOf<Kind>>;

export type Models = ReturnType<typeof createModels>;

export function createModels(
  {
    now,
    settings,
    tooDear,
  }: Pick<AiDeps, "now" | "settings"> & { tooDear: Pick<TooDear, "names"> },
  client: Client,
  env: Environment = process.env,
) {
  const cache = new Map<Kind, { until: number; list: Promise<List> }>();

  /** The list as it was at most an hour ago, or a minute if it has holes. */
  function listOf(kind: Kind): Promise<List> {
    const time = now().getTime();
    const kept = cache.get(kind);
    if (kept && kept.until > time) return kept.list;
    const list: Promise<List> = MODEL_LISTS[kind](client);
    const fresh = { until: time + HOUR, list };
    cache.set(kind, fresh);
    list.then(
      ({ isWhole }) => {
        if (!isWhole) fresh.until = time + MINUTE;
      },
      () => {
        if (cache.get(kind) === fresh) cache.delete(kind);
      },
    );
    return list;
  }

  /**
   * The models to choose from. Those whose providers keep nothing come first,
   * and each part has the newest first, as OpenRouter lists them. Those that
   * cost more than their price list says are left out.
   */
  async function offered<K extends Kind>(kind: K): Promise<ModelOf<K>[]> {
    const [{ models }, left] = await Promise.all([
      listOf(kind),
      tooDear.names(),
    ]);
    return models
      .filter(({ id }) => !left.has(id))
      .toSorted(
        (a, b) => Number(a.providerMayKeep) - Number(b.providerMayKeep),
      ) as ModelOf<K>[];
  }

  return {
    offered,

    /**
     * The model that a publication uses: its own choice, or the default. One
     * that isn't offered any more is an error, never a switch to another.
     */
    async chosen<K extends Kind>(
      kind: K,
      publicationId: string,
    ): Promise<ModelOf<K>> {
      const own = (await settings(publicationId))[`${kind}Model`]?.trim();
      const { setting, model } = DEFAULTS[kind];
      const id = own || env[setting]?.trim() || model;
      const { models, isWhole } = await listOf(kind);
      const found = models.find((one) => one.id === id);
      if ((await tooDear.names()).has(id)) {
        const others = await offered(kind);
        const best = others.find((one) => one.id === model) ?? others.at(0);
        throw modelTooDear(kind, id, { isDefault: !own, instead: best?.id });
      }
      if (found) return found as ModelOf<K>;
      // It may be the one whose prices couldn't be read just now.
      throw isWhole ? notOffered(kind, id, !own) : noList();
    },
  };
}
