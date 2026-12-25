/**
 * How long a text is, how to shorten it, and where its link goes. Shared by the
 * API and the browser app.
 */
import twitterText from "twitter-text";

const LINK = "{link}";

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const WORDS = new Intl.Segmenter(undefined, { granularity: "word" });

export function countGraphemes(text: string): number {
  return [...GRAPHEMES.segment(text)].length;
}

/**
 * The length as X counts it. twitter-text doesn't know emoji newer than 2019
 * and would count their parts, so each emoji is first replaced by a character
 * of the same weight, 2.
 */
export function countX(text: string): number {
  return twitterText.parseTweet(text.replace(/\p{RGI_Emoji}/gv, "字"))
    .weightedLength;
}

type Range = [start: number, end: number];

/** Where a text may not be cut: its links and `{link}`, in order. */
function unbreakable(text: string): Range[] {
  const ranges: Range[] = twitterText
    .extractUrlsWithIndices(text)
    .map(({ indices }) => indices);
  // Also addresses without a public domain, such as a local one.
  const others =
    /\{link\}|https?:\/\/[\w\-.~:/?#[\]@!$&'()*+,;=%]*[\w\-~/#@$&*+=%]/g;
  for (const match of text.matchAll(others)) {
    ranges.push([match.index, match.index + match[0].length]);
  }
  ranges.sort(([a], [b]) => a - b);

  const merged: Range[] = [];
  for (const [start, end] of ranges) {
    const last = merged.at(-1);
    if (last && start < last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/** Punctuation, symbols and space: what may follow a link that ends a text. */
const ONLY_MARKS = /^(?:[\p{P}\s]|\p{RGI_Emoji})*$/v;

/** Where the links that end the text start, or its length if none does. */
function tailStart(text: string, links: readonly Range[]): number {
  let start = text.length;
  for (const [from, to] of links.toReversed()) {
    if (!ONLY_MARKS.test(text.slice(to, start))) break;
    start = from;
  }
  return start;
}

/** Scripts that don't put spaces between words. */
const UNSPACED =
  /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}]/u;

/** The positions at which a word ends. */
function wordEnds(text: string): number[] {
  const ends: number[] = [];
  for (const { index } of WORDS.segment(text)) {
    if (index === 0) continue;
    const before = text[index - 1];
    const next = text[index];
    const spaced = /\s/.test(next) && !/\s/.test(before);
    if (spaced || (UNSPACED.test(before) && UNSPACED.test(next))) {
      ends.push(index);
    }
  }
  ends.push(text.length);
  return ends;
}

/**
 * Shortens a text to `max`, as counted by `count`, at a word and with "…".
 * Links and `{link}` stay whole, and those that end the text are kept. If even
 * they are longer than `max`, they are returned as they are.
 */
export function fit(
  text: string,
  max: number,
  count: (t: string) => number,
): string {
  if (count(text) <= max) return text;
  const trimmed = text.trimEnd();
  if (count(trimmed) <= max) return trimmed;

  const links = unbreakable(text);
  const start = tailStart(text, links);
  const tail = text.slice(start).trimStart();
  const head = text.slice(0, start).trimEnd();
  const gap = text.slice(head.length, text.length - tail.length);

  const shortened = (end: number) => {
    const kept = head.slice(0, end).replace(/[\s.,;:\-–—]+$/, "");
    // Apart from a link, so that "…" isn't read as part of its address.
    const afterLink = links.some(([, to]) => to === kept.length);
    const cut = afterLink ? `${kept} …` : `${kept}…`;
    return tail ? `${cut}${gap || " "}${tail}` : cut;
  };
  const longest = (ends: readonly number[]) => {
    let best: string | undefined;
    for (const end of ends) {
      if (links.some(([from, to]) => from < end && end < to)) continue;
      const candidate = shortened(end);
      if (count(candidate) > max) break;
      best = candidate;
    }
    return best;
  };

  const words = wordEnds(head);
  const atWord = longest(words);
  if (atWord !== undefined) return atWord;

  // Only a word that is too long by itself is cut.
  if (count(head.slice(0, words[0])) > max) {
    const graphemes = [...GRAPHEMES.segment(head.slice(0, words[0]))];
    const inWord = longest(graphemes.slice(1).map(({ index }) => index));
    if (inWord !== undefined) return inWord;
  }

  const bare = shortened(0);
  return count(bare) <= max || !tail ? bare : tail;
}

/** Puts the address wherever the text says `{link}`. */
export function fillLink(text: string, url: string): string {
  if (!/^https?:\/\/\S+$/i.test(url) || !URL.canParse(url)) {
    throw new Error("Enter a link that starts with http:// or https://.");
  }
  const filled = text.replaceAll(LINK, () => url);
  if (filled.includes(LINK)) {
    throw new Error(`The link may not contain ${LINK}. Enter another one.`);
  }
  return filled;
}
