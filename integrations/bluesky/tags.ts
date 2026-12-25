/** The hashtags and tags of a post, for the module and the piece. */
import { countGraphemes, linksIn } from "../../lib/text.js";
import type { LostTags } from "../types.js";
import { MAX_TAGS, TAG_LENGTH } from "./limits.js";

/**
 * `#word` after a space or at the start. Digits alone are no hashtag, and `#️⃣`
 * is an emoji.
 */
const HASHTAG = /(?<=^|\s)[#＃](?![\uFE0F\u20E3])([^\s\p{Cf}]+)/gu;

/** Punctuation at the end. It starts only where a run of it does. */
const AT_END = /(?<!\p{P})\p{P}+$/u;

/** Where the hashtags of a text stand, and their words. */
export function hashtagsIn(text: string) {
  const addresses = linksIn(text);
  return [...text.matchAll(HASHTAG)].flatMap(({ index, 0: all, 1: word }) => {
    const tag = word.replace(AT_END, "");
    if (/^\d*$/.test(tag) || countGraphemes(tag) > TAG_LENGTH) return [];
    const to = index + all.length - word.length + tag.length;
    // Two marks on one place would contradict each other.
    if (addresses.some(([start, end]) => start < to && index < end)) {
      return [];
    }
    return [{ from: index, to, tag }];
  });
}

const cleaned = (tag: string) => tag.trim().replace(/^[#＃]+/, "");

/** The tags that aren't in the text already. */
function beside(tags: readonly string[], text: string) {
  const written = new Set(hashtagsIn(text).map(({ tag }) => tag.toLowerCase()));
  return tags.filter((tag) => {
    const word = cleaned(tag);
    return word !== "" && !written.has(word.toLowerCase());
  });
}

const fits = (tag: string) => countGraphemes(cleaned(tag)) <= TAG_LENGTH;

/** Tags beside the text. Those that are in it already are left out. */
export const extraTags = (tags: readonly string[], text: string): string[] =>
  beside(tags, text).filter(fits).map(cleaned).slice(0, MAX_TAGS);

export function lostTags(tags: readonly string[], text: string): LostTags {
  const others = beside(tags, text);
  // Bluesky's tags don't differ by case.
  const word = (tag: string) => cleaned(tag).toLowerCase();
  const sent = new Set(extraTags(tags, text).map((tag) => tag.toLowerCase()));
  return {
    tooMany: others.filter((tag) => fits(tag) && !sent.has(word(tag))),
    tooLong: others.filter((tag) => !fits(tag)),
    noLetters: [],
    shortened: [],
  };
}
