/** How long a text is for its place, and where it is too long. */
import type { Composed } from "../../../../lib/compose.js";
import type { IntegrationModule } from "../../../../integrations/types.js";
import type { Channel } from "../../lib/newsroom.js";

export interface Length {
  count: number;
  /** Null where a text can be as long as it wants. */
  max: number | null;
  unit: "words" | "characters" | "bytes";
}

const UNSPACED = /[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Thai}]/u;
const WORDS = new Intl.Segmenter(undefined, { granularity: "word" });

/** As people count them, also where there are no spaces between words. */
export function countWords(text: string): number {
  if (!UNSPACED.test(text)) return text.match(/[\p{L}\p{N}]\S*/gu)?.length ?? 0;
  let count = 0;
  for (const { isWordLike } of WORDS.segment(text)) if (isWordLike) count++;
  return count;
}

export function limitOf(
  { content }: IntegrationModule,
  settings: Channel["settings"],
  hasMedia: boolean,
): number | null {
  const most = content.maxLengthFor?.(settings) ?? content.maxLength ?? null;
  const less = hasMedia ? content.maxLengthWithMedia : undefined;
  return less === undefined ? most : Math.min(less, most ?? less);
}

/** Counted by its module, as the place itself does. */
export function lengthOf(
  { text, markdown, media }: Composed,
  module: IntegrationModule,
  settings: Channel["settings"],
): Length {
  const max = limitOf(module, settings, media !== null);
  if (max === null) return { count: countWords(text), max, unit: "words" };
  const { content } = module;
  const count = content.count(content.counts === "markdown" ? markdown : text);
  return { count, max, unit: content.unit ?? "characters" };
}

/**
 * Where the first character stands that is too many, or null if all of it fits.
 * It looks only as far as it has to, as this runs with every key.
 */
export function overFrom(
  text: string,
  max: number,
  count: (text: string) => number,
): number | null {
  const isOver = (length: number) => count(text.slice(0, length)) > max;
  let high = Math.max(1, max);
  while (high < text.length && !isOver(high)) high *= 2;
  if (high >= text.length) {
    high = text.length;
    if (!isOver(high)) return null;
  }
  let low = 0;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (isOver(middle)) high = middle;
    else low = middle;
  }
  // Never between the halves of an emoji.
  return /[\uDC00-\uDFFF]/.test(text[low] ?? "") ? low - 1 : low;
}
