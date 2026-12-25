/**
 * What a provider asks for tokens, as OpenRouter lists it. It fails closed: a
 * price whose name isn't known here could come on top of what is reserved, so
 * then there is no price at all.
 */
import { isAmount } from "./money.js";
import type { TokenPrice } from "./prices.js";

/** Dollars for a token, or for a call. */
export interface Rates {
  prompt: number;
  completion: number;
  request: number;
  input_cache_write: number;
  internal_reasoning: number;
  image_output: number;
  image_token: number;
}

/** Prices that never apply to what is sent here, and why. */
const NOT_FOR_US = new Set([
  // Less than the prompt's price, which is what counts.
  "input_cache_read",
  "discount",
  // Only for a cache that a request asks for.
  "input_cache_write_1h",
  // Only for a search that a request asks for. Models that search without
  // being asked are left out by name, in `documented.ts`.
  "web_search",
  // No request to a text model has an image or a sound in it.
  "image",
  "audio",
  "audio_output",
  "input_audio_cache",
]);

/** When an override applies. The hours don't matter: the dearest one counts. */
const HOURS = new Set(["utc_days", "utc_start", "utc_end"]);
const FROM_TOKENS = "min_prompt_tokens";

/** The prices in a record, on top of `usual`, or null if one isn't known. */
function read(
  record: Readonly<Record<string, unknown>>,
  usual: Rates,
): Rates | null {
  const rates = { ...usual };
  for (const [name, value] of Object.entries(record)) {
    if (NOT_FOR_US.has(name) || name === "overrides") continue;
    const isText = typeof value === "string" && value.trim() !== "";
    const usd = isText ? Number(value) : value;
    if (!isAmount(usd)) return null;
    if (Object.hasOwn(rates, name)) rates[name as keyof Rates] = usd;
    else if (usd !== 0) return null;
  }
  return rates;
}

export function ratesOf(
  pricing: Readonly<Record<string, unknown>>,
): Rates | null {
  if (!("prompt" in pricing) || !("completion" in pricing)) return null;
  return read(pricing, {
    prompt: 0,
    completion: 0,
    request: 0,
    input_cache_write: 0,
    internal_reasoning: 0,
    image_output: 0,
    image_token: 0,
  });
}

/** Every price that a text can come to at one provider, or null. */
export function tokenPrices(
  pricing: Readonly<Record<string, unknown>>,
): TokenPrice[] | null {
  const usual = ratesOf(pricing);
  const overrides = pricing.overrides ?? [];
  if (!usual || !Array.isArray(overrides)) return null;
  const all = [{}, ...(overrides as unknown[])].map((override) => {
    if (typeof override !== "object" || override === null) return null;
    const entries = Object.entries(override).filter(
      ([name]) => !HOURS.has(name) && name !== FROM_TOKENS,
    );
    const from = (override as Record<string, unknown>)[FROM_TOKENS] ?? 0;
    const rates = read(Object.fromEntries(entries), usual);
    if (!rates || !isAmount(from)) return null;
    return {
      fromTokens: from,
      inputUsd: Math.max(rates.prompt, rates.input_cache_write),
      outputUsd: Math.max(rates.completion, rates.internal_reasoning),
      callUsd: rates.request,
    };
  });
  return all.every((price) => price !== null) ? all : null;
}
