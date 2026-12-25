/**
 * OpenRouter's current models: those that Masthead may use, and what each can
 * do. Left out is whatever can't keep to the privacy rule, and whatever has
 * no price that can be worked out before a call.
 */
import { z } from "zod";
import type { Client } from "./client.js";
import type { AiDeps, Environment } from "./deps.js";
import { DOCUMENTED } from "./documented.js";
import { fromMicros, isAmount, toMicros } from "./money.js";
import {
  imagePrice,
  textPrice,
  type ImageOptions,
  type ImagePrice,
  type TextOptions,
  type TokenPrice,
} from "./prices.js";
import { notOffered } from "./problems.js";
import type { Kind } from "./tables.js";
import { videoPrice, type VideoOptions } from "./video-price.js";

const HOUR = 3_600_000;

const DEFAULTS: Record<Kind, { setting: string; model: string }> = {
  text: { setting: "MASTHEAD_AI_MODEL", model: "anthropic/claude-sonnet-5.6" },
  image: {
    setting: "MASTHEAD_IMAGE_MODEL",
    // As good as Google's, whose highest price is $1.99, and no provider of it
    // keeps anything. Most of the others with zero retention are behind.
    model: "microsoft/mai-image-2.7",
  },
  video: {
    setting: "MASTHEAD_VIDEO_MODEL",
    model: "bytedance/seedance-2.6-flash",
  },
};

interface AnyModel {
  id: string;
  name: string;
  /**
   * Whether a provider may keep what its abuse checks flag. OpenRouter counts
   * it as zero retention unless the account's settings say otherwise.
   */
  keepsFlagged: boolean;
}

export interface TextModel extends AnyModel {
  kind: "text";
  maxOutputTokens: number;
  /** How much it can be told to think first. Empty if it can't. */
  efforts: readonly string[];
  prices: readonly TokenPrice[];
}

export interface ImageModel extends AnyModel {
  kind: "image";
  /** Empty if it has no choice. */
  resolutions: readonly string[];
  aspectRatios: readonly string[];
  /** How many images it makes in one call. */
  perCall: number;
  /** Whether it can start from an image. */
  takesImage: boolean;
  prices: readonly ImagePrice[];
}

export interface VideoModel extends AnyModel {
  kind: "video";
  seconds: readonly number[];
  resolutions: readonly string[];
  aspectRatios: readonly string[];
  takesFirstFrame: boolean;
  /** Whether sound can be switched on and off. */
  hasAudioChoice: boolean;
  sizes: readonly string[];
  skus: Readonly<Record<string, string>>;
}

interface ModelByKind {
  text: TextModel;
  image: ImageModel;
  video: VideoModel;
}
interface OptionsByKind {
  text: TextOptions;
  image: ImageOptions;
  video: VideoOptions;
}
export type ModelOf<K extends Kind> = ModelByKind[K];
export type OptionsOf<K extends Kind> = OptionsByKind[K];

const has = <T>(list: readonly T[], value: T | undefined) =>
  value !== undefined && list.includes(value);

function priceOf(
  model: TextModel | ImageModel | VideoModel,
  given: TextOptions | ImageOptions | VideoOptions,
): number | null {
  switch (model.kind) {
    case "text":
      return textPrice(model.prices, given as TextOptions);
    case "image": {
      const options = given as ImageOptions;
      const { count, resolution, from } = options;
      if (!Number.isInteger(count) || count < 1) return null;
      if (resolution && !has(model.resolutions, resolution)) return null;
      if (from && !model.takesImage) return null;
      return imagePrice(model.prices, options);
    }
    case "video": {
      const options = given as VideoOptions;
      const canMake =
        has(model.seconds, options.seconds) &&
        has(model.resolutions, options.resolution) &&
        has(model.aspectRatios, options.aspectRatio) &&
        (!options.firstFrame || model.takesFirstFrame);
      if (!canMake) return null;
      // A model without a choice may make sound even if nobody wants it.
      const audio = options.audio !== false || !model.hasAudioChoice;
      return videoPrice(model.skus, model.sizes, { ...options, audio });
    }
  }
}

/**
 * The most that a call can cost, in dollars, or null if that can't be worked
 * out or the model can't do it.
 */
export function maxPrice<K extends Kind>(
  _kind: K,
  model: ModelOf<K>,
  options: OptionsOf<K>,
): number | null {
  const usd = priceOf(model, options);
  return isAmount(usd) ? fromMicros(toMicros(usd)) : null;
}

// What the lists say. An entry that doesn't fit is left out.

const Price = z.string().trim().min(1).transform(Number).refine(isAmount);

const Rates = z.object({
  prompt: Price,
  completion: Price,
  request: Price.default(0),
  input_cache_write: Price.default(0),
  internal_reasoning: Price.default(0),
  image_output: Price.default(0),
});

const Endpoint = z.object({
  model_id: z.string(),
  tag: z.string(),
  context_length: z.number(),
  max_completion_tokens: z.number().nullish(),
  safety_retention: z.boolean().default(false),
  pricing: Rates.extend({
    overrides: z
      .array(
        Rates.partial().extend({ min_prompt_tokens: z.number().default(0) }),
      )
      .default([]),
  }),
});
type Endpoint = z.output<typeof Endpoint>;

/** Of an endpoint, also if its price can't be read. */
const EndpointName = z.object({ model_id: z.string() });

const Text = z.object({
  id: z.string(),
  name: z.string(),
  architecture: z.object({
    input_modalities: z.array(z.string()),
    output_modalities: z.array(z.string()),
  }),
  endpoints: z.array(z.string()).optional(),
  reasoning: z
    .object({ supported_efforts: z.array(z.string()).nullish() })
    .nullish()
    .catch(null),
});

const Named = z.object({
  id: z.string().regex(/^[\w.~-]+\/[\w.:~-]+$/),
  name: z.string(),
});

const Choice = z.object({ values: z.array(z.string()) });
const Range = z.object({ min: z.number(), max: z.number() });

const ImageEndpoints = z.object({
  endpoints: z.array(
    z.object({
      provider_tag: z.string().nullable(),
      supported_parameters: z.object({
        resolution: Choice.optional(),
        aspect_ratio: Choice.optional(),
        n: Range.optional(),
        input_references: Range.optional(),
      }),
      pricing: z.array(
        z.object({
          billable: z.string(),
          unit: z.string(),
          cost_usd: z.number().refine(isAmount),
          variant: z.string().nullish(),
        }),
      ),
    }),
  ),
});

const Video = z.object({
  id: z.string(),
  name: z.string(),
  supported_durations: z.array(z.number()),
  supported_resolutions: z.array(z.string()),
  supported_aspect_ratios: z.array(z.string()),
  supported_sizes: z.array(z.string()).nullish(),
  supported_frame_images: z.array(z.string()).nullish(),
  required_input_modalities: z.array(z.string()).default([]),
  pricing_skus: z.record(z.string(), z.string()),
  output_modalities: z
    .array(
      z.object({
        supported_parameters: z.record(z.string(), z.unknown()).default({}),
      }),
    )
    .default([]),
});

const List = z.object({ data: z.array(z.unknown()) });

/** The entries of a list that make sense. */
const entriesOf = <T>(list: unknown, schema: z.ZodType<T>): T[] =>
  List.parse(list).data.flatMap((entry) => {
    const found = schema.safeParse(entry);
    return found.success ? [found.data] : [];
  });

/** What each model's providers with zero retention ask for. */
function byModel(list: unknown): Map<string, Endpoint[]> {
  const priced = Map.groupBy(
    entriesOf(list, Endpoint),
    ({ model_id }) => model_id,
  );
  const listed = Map.groupBy(
    entriesOf(list, EndpointName),
    ({ model_id }) => model_id,
  );
  // Any of its providers may answer, so all of them need a price.
  for (const [id, all] of listed) {
    if (priced.get(id)?.length !== all.length) priced.delete(id);
  }
  return priced;
}

function tokenPrices({ pricing }: Endpoint): TokenPrice[] {
  const { overrides, ...usual } = pricing;
  return [{ min_prompt_tokens: 0 }, ...overrides].map((override) => {
    const rates = { ...usual, ...override };
    return {
      fromTokens: rates.min_prompt_tokens,
      inputUsd: Math.max(rates.prompt, rates.input_cache_write),
      outputUsd: Math.max(rates.completion, rates.internal_reasoning),
      callUsd: rates.request,
    };
  });
}

/** The lowest of the limits that are known, or null. */
const leastOf = (...limits: (number | null | undefined)[]) => {
  const known = limits.filter((limit) => limit != null);
  return known.length > 0 ? Math.min(...known) : null;
};

/** What every one of the lists has. */
const inAll = (lists: (string[] | undefined)[]): string[] =>
  (lists[0] ?? []).filter((value) =>
    lists.every((list) => list?.includes(value)),
  );

async function textModels(client: Client): Promise<TextModel[]> {
  const [models, zdr] = await Promise.all([
    client.list("/models"),
    client.list("/endpoints/zdr"),
  ]);
  const providers = byModel(zdr);
  return entriesOf(models, Text).flatMap((entry) => {
    const { input_modalities, output_modalities } = entry.architecture;
    const chats =
      entry.endpoints?.includes("/api/v1/chat/completions") ??
      !entry.id.includes(":");
    const isText =
      input_modalities.includes("text") && output_modalities.join() === "text";
    const mine = providers.get(entry.id);
    if (!mine || !chats || !isText) return [];
    return {
      kind: "text",
      id: entry.id,
      name: entry.name,
      keepsFlagged: mine.some((one) => one.safety_retention),
      maxOutputTokens: Math.max(
        ...mine.map((one) => one.max_completion_tokens ?? one.context_length),
      ),
      efforts: entry.reasoning?.supported_efforts ?? [],
      prices: mine.flatMap(tokenPrices),
    };
  });
}

async function imageModels(client: Client): Promise<ImageModel[]> {
  const [models, zdr] = await Promise.all([
    client.list("/images/models"),
    client.list("/endpoints/zdr"),
  ]);
  const providers = byModel(zdr);
  const found = entriesOf(models, Named).map(async ({ id, name }) => {
    const mine = providers.get(id);
    if (!mine) return [];
    const list = ImageEndpoints.safeParse(
      await client.list(`/images/models/${id}/endpoints`),
    );
    const usable = (list.data?.endpoints ?? []).flatMap((endpoint) => {
      const rates = mine.find(({ tag }) => tag === endpoint.provider_tag);
      return rates ? [{ ...endpoint, rates }] : [];
    });
    if (usable.length === 0) return [];
    const parameters = usable.map((one) => one.supported_parameters);
    const images = parameters.map((one) => one.input_references);
    // One that only changes an image can't start from a prompt.
    if (images.some((range) => range && range.min > 0)) return [];
    const model: ImageModel = {
      kind: "image",
      id,
      name,
      keepsFlagged: usable.some(({ rates }) => rates.safety_retention),
      resolutions: inAll(parameters.map((one) => one.resolution?.values)),
      aspectRatios: inAll(parameters.map((one) => one.aspect_ratio?.values)),
      perCall: Math.min(...parameters.map((one) => one.n?.max ?? 1)),
      takesImage: images.every((range) => range && range.max > 0),
      prices: usable.map(({ pricing, rates }) => ({
        lines: pricing,
        inputUsd: rates.pricing.prompt,
        outputUsd: Math.max(
          rates.pricing.completion,
          rates.pricing.image_output,
        ),
        maxInputTokens: rates.context_length,
        maxOutputTokens: leastOf(
          rates.max_completion_tokens,
          DOCUMENTED[id]?.mostTokens,
        ),
      })),
    };
    const sizes = model.resolutions.length ? model.resolutions : [undefined];
    const isPriced = sizes.every(
      (resolution) =>
        maxPrice("image", model, {
          count: 1,
          resolution,
          from: model.takesImage,
        }) !== null,
    );
    return isPriced ? [model] : [];
  });
  return (await Promise.all(found)).flat();
}

async function videoModels(client: Client): Promise<VideoModel[]> {
  const list = entriesOf(await client.list("/videos/models"), Video);
  return list.flatMap((entry) => {
    if (entry.required_input_modalities.some((one) => one !== "text")) {
      return [];
    }
    const model: VideoModel = {
      kind: "video",
      id: entry.id,
      name: entry.name,
      // No video has zero retention, and the app says so where one is made.
      keepsFlagged: true,
      seconds: entry.supported_durations.filter((seconds) => seconds > 0),
      resolutions: entry.supported_resolutions,
      aspectRatios: entry.supported_aspect_ratios,
      takesFirstFrame:
        entry.supported_frame_images?.includes("first_frame") ?? false,
      hasAudioChoice: entry.output_modalities.some(
        (one) => "generate_audio" in one.supported_parameters,
      ),
      sizes: entry.supported_sizes ?? [],
      skus: entry.pricing_skus,
    };
    const seconds = model.seconds.at(0);
    const isPriced =
      seconds !== undefined &&
      model.resolutions.length > 0 &&
      model.aspectRatios.length > 0 &&
      model.resolutions.every((resolution) =>
        model.aspectRatios.every(
          (aspectRatio) =>
            maxPrice("video", model, {
              seconds,
              resolution,
              aspectRatio,
              firstFrame: model.takesFirstFrame,
            }) !== null,
        ),
      );
    return isPriced ? [model] : [];
  });
}

const LOAD: { [K in Kind]: (client: Client) => Promise<ModelOf<K>[]> } = {
  text: textModels,
  image: imageModels,
  video: videoModels,
};

export type Models = ReturnType<typeof createModels>;

export function createModels(
  { now, settings }: Pick<AiDeps, "now" | "settings">,
  client: Client,
  env: Environment = process.env,
) {
  const cache = new Map<
    Kind,
    { until: number; models: Promise<ModelOf<Kind>[]> }
  >();

  /**
   * The models to choose from, as they were at most an hour ago. Those whose
   * providers keep nothing at all come first, and each part has the newest
   * first, as OpenRouter lists them.
   */
  function offered<K extends Kind>(kind: K): Promise<ModelOf<K>[]> {
    const time = now().getTime();
    let kept = cache.get(kind);
    if (!kept || kept.until <= time) {
      const list = LOAD[kind](client) as Promise<ModelOf<Kind>[]>;
      const models = list.then((all) =>
        all.toSorted((a, b) => Number(a.keepsFlagged) - Number(b.keepsFlagged)),
      );
      const fresh = { until: time + HOUR, models };
      cache.set(kind, fresh);
      models.catch(() => {
        if (cache.get(kind) === fresh) cache.delete(kind);
      });
      kept = fresh;
    }
    return kept.models as Promise<ModelOf<K>[]>;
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
      const found = (await offered(kind)).find((one) => one.id === id);
      if (!found) throw notOffered(kind, id, !own);
      return found;
    },
  };
}
