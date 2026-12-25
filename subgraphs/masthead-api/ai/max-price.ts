/** What a model of each kind can do, and the most that a call to it can cost. */
import { fromMicros, isAmount, toMicros } from "./money.js";
import {
  imagePrice,
  textPrice,
  type ImageOptions,
  type ImagePrice,
  type TextOptions,
  type TokenPrice,
} from "./prices.js";
import type { Kind } from "./tables.js";
import { videoPrice, type VideoOptions } from "./video-price.js";

interface AnyModel {
  id: string;
  name: string;
  /**
   * Whether one of its providers may keep any request for a while, flagged or
   * not, to look for abuse. OpenRouter calls that safety retention and counts
   * it as zero retention, unless the account's settings say otherwise.
   */
  providerMayKeep: boolean;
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
  /** The lengths it can make, the shortest first. */
  seconds: readonly number[];
  resolutions: readonly string[];
  aspectRatios: readonly string[];
  takesFirstFrame: boolean;
  /** Whether sound can be switched on and off. */
  hasAudioChoice: boolean;
  sizes: readonly string[];
  skus: Readonly<Record<string, string>>;
}

export interface ModelByKind {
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

function priceOf(model: ModelOf<Kind>, given: OptionsOf<Kind>): number | null {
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
