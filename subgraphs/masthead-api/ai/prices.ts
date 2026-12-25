/**
 * The most that a text or some images can cost, from OpenRouter's lists. Any
 * provider in the lists may answer, so the dearest one counts. Null means
 * that it can't be worked out, and then the call isn't made.
 */

/** Tokens that a provider puts around the messages, such as its template. */
const AROUND_TOKENS = 1_000;

/**
 * Longer prompts for images and videos aren't sent. So a price can be shown
 * before there is a prompt.
 */
export const MAX_PROMPT_LENGTH = 4_000;
/** No character of a string takes more than three bytes in UTF-8. */
const PROMPT_TOKENS = MAX_PROMPT_LENGTH * 3 + AROUND_TOKENS;

/** What a provider asks for a token, from so many tokens of input on. */
export interface TokenPrice {
  fromTokens: number;
  inputUsd: number;
  outputUsd: number;
  callUsd: number;
}

export interface TextOptions {
  /** The messages in UTF-8. No token is shorter than a byte. */
  inputBytes: number;
  maxTokens: number;
}

export function textPrice(
  prices: readonly TokenPrice[],
  { inputBytes, maxTokens }: TextOptions,
): number | null {
  const tokens = inputBytes + AROUND_TOKENS;
  const all = prices
    .filter(({ fromTokens }) => fromTokens <= tokens)
    .map(
      ({ inputUsd, outputUsd, callUsd }) =>
        tokens * inputUsd + maxTokens * outputUsd + callUsd,
    );
  return all.length > 0 ? Math.max(...all) : null;
}

/** A line of an image model's price list. */
export interface ImageLine {
  billable: string;
  unit: string;
  cost_usd: number;
  variant?: string | null;
}

/** What one provider of an image model asks for. */
export interface ImagePrice {
  lines: readonly ImageLine[];
  /** For a token of the prompt, or of an image to start from. */
  inputUsd: number;
  /** For a token of what it writes, whether text or image. */
  outputUsd: number;
  maxInputTokens: number;
  maxOutputTokens: number | null;
}

export interface ImageOptions {
  count: number;
  resolution?: string;
  /** Whether there is an image to start from. */
  from?: boolean;
}

/** The size that a variant such as `2k` or `high_1.5k` is for, if it is. */
const sizeOf = (variant: string | null | undefined) =>
  /(?:^|_)(\d+(?:\.\d+)?k|\d{3,4})$/i.exec(variant ?? "")?.[1].toLowerCase();

/** The most that a single image can cost at one provider. */
function oneImage(
  price: ImagePrice,
  { resolution, from = false }: ImageOptions,
): number | null {
  const applies = ({ variant }: ImageLine) => {
    const size = sizeOf(variant);
    return !size || !resolution || size === resolution.toLowerCase();
  };
  const dearest = (billables: string[], unit: string) =>
    Math.max(
      ...price.lines
        .filter(
          (line) =>
            billables.includes(line.billable) &&
            line.unit === unit &&
            applies(line),
        )
        .map(({ cost_usd }) => cost_usd),
    );
  const isKnown = price.lines.every(
    ({ billable, unit }) =>
      // Nothing of ours is billed as a font.
      billable === "input_font" ||
      (["input_text", "input_image", "input_reference"].includes(billable) &&
        ["token", "image", "request"].includes(unit)) ||
      (billable === "output_image" &&
        ["token", "image", "request"].includes(unit)),
  );
  if (!isKnown) return null;

  const pictures = ["input_image", "input_reference"];
  const perImage = dearest(["output_image"], "image");
  const perToken = dearest(["output_image"], "token");
  if (perImage === -Infinity && perToken === -Infinity) return null;

  let usd = Math.max(0, dearest(["output_image", "input_text"], "request"));
  if (perImage !== -Infinity) usd += perImage;
  if (perToken !== -Infinity) {
    if (price.maxOutputTokens === null) return null;
    usd += price.maxOutputTokens * Math.max(perToken, price.outputUsd);
  }
  const inputUsd = Math.max(
    price.inputUsd,
    dearest(["input_text", ...(from ? pictures : [])], "token"),
  );
  // How many tokens an image takes isn't said, only how many fit in all.
  usd +=
    inputUsd *
    (from
      ? price.maxInputTokens
      : Math.min(PROMPT_TOKENS, price.maxInputTokens));
  if (from) {
    usd += Math.max(0, dearest(pictures, "image"));
    usd += Math.max(0, dearest(pictures, "request"));
  }
  return usd;
}

/**
 * What images usually cost, by the price of an image or the tokens that one
 * is known to take. Null if a provider's price needs more than that.
 */
export function usualImagePrice(
  prices: readonly ImagePrice[],
  { count, resolution }: ImageOptions,
  imageTokens: Readonly<Record<string, number>> = {},
): number | null {
  const tokens: number | undefined = imageTokens[resolution ?? ""];
  const each = prices.map(({ lines }) => {
    const costs = lines
      .filter(({ billable }) => billable === "output_image")
      // Without the surcharges for what is never asked for.
      .filter(
        ({ variant }) =>
          !variant || sizeOf(variant) === resolution?.toLowerCase(),
      )
      .map(({ unit, cost_usd }) => {
        if (unit === "image") return cost_usd;
        return unit === "token" && tokens ? cost_usd * tokens : null;
      });
    return costs.length === 0 || costs.includes(null)
      ? null
      : Math.max(...(costs as number[]));
  });
  if (each.length === 0 || each.includes(null)) return null;
  return count * Math.max(...(each as number[]));
}

/** Each image counts as a call of its own, which some models need. */
export function imagePrice(
  prices: readonly ImagePrice[],
  options: ImageOptions,
): number | null {
  const each = prices.map((price) => oneImage(price, options));
  if (each.length === 0 || each.includes(null)) return null;
  return options.count * Math.max(...(each as number[]));
}
