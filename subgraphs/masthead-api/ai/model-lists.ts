/**
 * Reads the models out of OpenRouter's lists. Left out is whatever can't keep
 * to the privacy rule, and whatever has no highest price that can be worked
 * out before a call. An entry that doesn't make sense is left out, too.
 */
import { z } from "zod";
import type { Client } from "./client.js";
import { IMAGE_TOKENS, WITHOUT_LIMIT } from "./documented.js";
import {
  maxPrice,
  type ImageModel,
  type ModelByKind,
  type TextModel,
  type VideoModel,
} from "./max-price.js";
import { isAmount } from "./money.js";
import { ratesOf, tokenPrices } from "./price-list.js";
import type { Kind } from "./tables.js";

/** Shorter ones can be billed for more than was asked for: `video-price.ts`. */
const LEAST_SECONDS = 4;

export interface Loaded<T> {
  models: T[];
  /** False if something couldn't be read, and may be there the next time. */
  isWhole: boolean;
}

const Endpoint = z.object({
  model_id: z.string(),
  tag: z.string(),
  context_length: z.number(),
  max_completion_tokens: z.number().nullish(),
  supported_parameters: z.array(z.string()),
  safety_retention: z.boolean().default(false),
  pricing: z.record(z.string(), z.unknown()),
});
type Endpoint = z.output<typeof Endpoint>;

/** Of an endpoint, also if the rest of it can't be read. */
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
type ImageEndpoint = z.output<typeof ImageEndpoints>["endpoints"][number];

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

/** Each model's providers with zero retention. */
function byModel(list: unknown): Map<string, Endpoint[]> {
  const read = Map.groupBy(
    entriesOf(list, Endpoint),
    ({ model_id }) => model_id,
  );
  const listed = Map.groupBy(
    entriesOf(list, EndpointName),
    ({ model_id }) => model_id,
  );
  // Any of its providers may answer, so all of them have to make sense.
  for (const [id, all] of listed) {
    if (read.get(id)?.length !== all.length) read.delete(id);
  }
  return read;
}

/** The list without nulls, or null if there is one in it. */
const allOf = <T>(list: (T | null)[]): T[] | null =>
  list.every((one) => one !== null) ? list : null;

/** What every one of the lists has. */
const inAll = (lists: (string[] | undefined)[]): string[] =>
  (lists[0] ?? []).filter((value) =>
    lists.every((list) => list?.includes(value)),
  );

/** Whether nothing that is billed gets past `max_tokens`. */
const hasLimit = (id: string, providers: readonly Endpoint[]) =>
  !WITHOUT_LIMIT.some(({ name }) => name.test(id)) &&
  providers.every(({ supported_parameters }) =>
    ["max_tokens", "max_completion_tokens"].some((limit) =>
      supported_parameters.includes(limit),
    ),
  );

function textModel(
  entry: z.output<typeof Text>,
  providers: readonly Endpoint[],
): TextModel | null {
  const { input_modalities, output_modalities } = entry.architecture;
  const chats =
    entry.endpoints?.includes("/api/v1/chat/completions") ??
    !entry.id.includes(":");
  const isText =
    input_modalities.includes("text") && output_modalities.join() === "text";
  const prices = allOf(providers.map(({ pricing }) => tokenPrices(pricing)));
  if (!chats || !isText || !prices || !hasLimit(entry.id, providers)) {
    return null;
  }
  return {
    kind: "text",
    id: entry.id,
    name: entry.name,
    providerMayKeep: providers.some((one) => one.safety_retention),
    maxOutputTokens: Math.max(
      ...providers.map(
        (one) => one.max_completion_tokens ?? one.context_length,
      ),
    ),
    efforts: entry.reasoning?.supported_efforts ?? [],
    prices: prices.flat(),
  };
}

async function textModels(client: Client): Promise<Loaded<TextModel>> {
  const [list, zdr] = await Promise.all([
    client.list("/models"),
    client.list("/endpoints/zdr"),
  ]);
  const providers = byModel(zdr);
  const models = entriesOf(list, Text).flatMap((entry) => {
    const mine = providers.get(entry.id);
    return (mine && textModel(entry, mine)) ?? [];
  });
  return { models, isWhole: true };
}

function imageModel(
  { id, name }: z.output<typeof Named>,
  endpoints: readonly ImageEndpoint[],
  providers: readonly Endpoint[],
): ImageModel | null {
  const usable = endpoints.flatMap((endpoint) => {
    const provider = providers.find(({ tag }) => tag === endpoint.provider_tag);
    return provider ? [{ ...endpoint, provider }] : [];
  });
  if (usable.length === 0) return null;
  const parameters = usable.map((one) => one.supported_parameters);
  const images = parameters.map((one) => one.input_references);
  // One that only changes an image can't start from a prompt.
  if (images.some((range) => range && range.min > 0)) return null;

  const prices = allOf(
    usable.map(({ pricing, provider }) => {
      const rates = ratesOf(provider.pricing);
      return (
        rates && {
          lines: pricing,
          inputUsd: rates.prompt,
          outputUsd: Math.max(
            rates.completion,
            rates.image_output,
            rates.image_token,
          ),
          maxInputTokens: provider.context_length,
          maxOutputTokens:
            IMAGE_TOKENS[id]?.most ?? provider.max_completion_tokens ?? null,
        }
      );
    }),
  );
  if (!prices) return null;

  const model: ImageModel = {
    kind: "image",
    id,
    name,
    providerMayKeep: usable.some(({ provider }) => provider.safety_retention),
    resolutions: inAll(parameters.map((one) => one.resolution?.values)),
    aspectRatios: inAll(parameters.map((one) => one.aspect_ratio?.values)),
    perCall: Math.min(...parameters.map((one) => one.n?.max ?? 1)),
    takesImage: images.every((range) => range && range.max > 0),
    prices,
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
  return isPriced ? model : null;
}

async function imageModels(client: Client): Promise<Loaded<ImageModel>> {
  const [list, zdr] = await Promise.all([
    client.list("/images/models"),
    client.list("/endpoints/zdr"),
  ]);
  const providers = byModel(zdr);
  let isWhole = true;
  const models = await Promise.all(
    entriesOf(list, Named).map(async (entry) => {
      const mine = providers.get(entry.id);
      if (!mine) return [];
      try {
        const page = await client.list(`/images/models/${entry.id}/endpoints`);
        const { data } = ImageEndpoints.safeParse(page);
        return (data && imageModel(entry, data.endpoints, mine)) ?? [];
      } catch {
        // One page that can't be read takes out one model.
        isWhole = false;
        return [];
      }
    }),
  );
  return { models: models.flat(), isWhole };
}

function videoModel(entry: z.output<typeof Video>): VideoModel | null {
  if (entry.required_input_modalities.some((one) => one !== "text")) {
    return null;
  }
  const model: VideoModel = {
    kind: "video",
    id: entry.id,
    name: entry.name,
    // No video has zero retention.
    providerMayKeep: true,
    seconds: entry.supported_durations
      .filter((seconds) => seconds >= LEAST_SECONDS)
      .toSorted((a, b) => a - b),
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
  return isPriced ? model : null;
}

async function videoModels(client: Client): Promise<Loaded<VideoModel>> {
  const list = entriesOf(await client.list("/videos/models"), Video);
  return {
    models: list.flatMap((entry) => videoModel(entry) ?? []),
    isWhole: true,
  };
}

export const MODEL_LISTS: {
  [K in Kind]: (client: Client) => Promise<Loaded<ModelByKind[K]>>;
} = { text: textModels, image: imageModels, video: videoModels };
