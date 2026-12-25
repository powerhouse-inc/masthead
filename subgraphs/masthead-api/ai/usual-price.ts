/**
 * What a call usually costs, beside the most that it can cost: by the
 * publication's own calls, or else by what is documented.
 */
import { DOCUMENTED } from "./documented.js";
import type { Kit } from "./kit.js";
import { maxPrice, type ModelOf, type OptionsOf } from "./models.js";
import { fromMicros, toMicros } from "./money.js";
import {
  usualImagePrice,
  type ImageOptions,
  type TextOptions,
} from "./prices.js";
import type { Kind } from "./tables.js";
import { videoPrice, type VideoOptions } from "./video-price.js";

function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length / 2;
  return (sorted[Math.ceil(middle) - 1] + sorted[Math.floor(middle)]) / 2;
}

function documentedPrice(
  model: ModelOf<Kind>,
  options: TextOptions | ImageOptions | VideoOptions,
): number | null {
  switch (model.kind) {
    case "text":
      return null;
    case "image":
      return usualImagePrice(
        model.prices,
        options as ImageOptions,
        DOCUMENTED[model.id]?.imageTokens,
      );
    case "video":
      return videoPrice(model.skus, model.sizes, options as VideoOptions, {
        withRoom: false,
      });
  }
}

/** In dollars, or null if nobody can say. */
export async function usualPrice<K extends Kind>(
  { budget }: Pick<Kit, "budget">,
  publicationId: string,
  kind: K,
  model: ModelOf<K>,
  options: OptionsOf<K>,
): Promise<number | null> {
  const most = maxPrice(kind, model, options);
  if (most === null) return null;
  const calls = await budget.typical(publicationId, { kind, model: model.id });
  const exact = (usd: number) => fromMicros(toMicros(usd));
  if (calls.length === 0) {
    const usd = documentedPrice(model, options);
    return usd === null ? null : Math.min(most, exact(usd));
  }
  if (kind === "text") return exact(median(calls.map(({ usd }) => usd)));
  // Four images cost more than one, and ten seconds more than five. So it is
  // the median of what part of its highest price each call cost.
  const part = median(calls.map(({ usd, maxUsd }) => usd / maxUsd));
  return Math.min(most, exact(most * part));
}
