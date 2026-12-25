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

/** As long as a link on X, and never part of an address beside it. */
const X_LINK = "·".repeat(23);

/**
 * The length as X counts it, with `{link}` as the link that takes its place.
 * twitter-text doesn't know emoji newer than 2019 and would count their parts,
 * so each emoji is first replaced by a character of the same weight, 2.
 */
export function countX(text: string): number {
  const weighed = text
    .replaceAll(LINK, X_LINK)
    .replace(/\p{RGI_Emoji}/gv, "字");
  return twitterText.parseTweet(weighed).weightedLength;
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

/** Punctuation, symbols and space: not worth an "…" when dropped. */
const ONLY_MARKS = /^(?:[\p{P}\s]|\p{RGI_Emoji})*$/v;

/** The link a shortened text must still have: `{link}`, or else a real one. */
function keptLink(text: string, links: readonly Range[]): Range | undefined {
  const part = ([from, to]: Range) => text.slice(from, to);
  return (
    links.findLast((range) => part(range).includes(LINK)) ??
    links.findLast((range) => /^https?:\/\//i.test(part(range)))
  );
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
 * Shortens a text to `max`, as counted by `count`, at a word and with "…" where
 * it was cut. Links and `{link}` stay whole. `{link}`, or else the last real
 * link, is always kept: the text after it is shortened first, then the text
 * before it. Throws a `RangeError` if that link alone is longer than `max`.
 */
export function fit(
  text: string,
  max: number,
  count: (t: string) => number,
): string {
  if (count(text) <= max) return text;
  const whole = text.trimEnd();
  if (count(whole) <= max) return whole;

  const links = unbreakable(whole);
  const words = wordEnds(whole);
  const fits = (candidate: string) => count(candidate) <= max;

  /** `whole` from `from` to `to`, cut there, with its "…". */
  const cutOff = (from: number, to: number) => {
    const part = whole.slice(from, to).replace(/[\s.,;:\-–—]+$/, "");
    // Apart from a link, so that "…" isn't read as part of its address.
    const afterLink =
      part === "" || links.some(([, end]) => end === from + part.length);
    return afterLink ? `${part} …` : `${part}…`;
  };

  /**
   * The longest `render` that fits, of the words from `from` up to but not at
   * `to`. A word that is too long by itself is cut between graphemes.
   */
  const longest = (
    from: number,
    to: number,
    render: (end: number) => string,
  ) => {
    const upTo = (ends: readonly number[]) => {
      let best: string | undefined;
      for (const end of ends) {
        if (end <= from || end >= to) continue;
        if (links.some(([start, stop]) => start < end && end < stop)) continue;
        const candidate = render(end);
        if (!fits(candidate)) break;
        best = candidate;
      }
      return best;
    };
    const atWord = upTo(words);
    if (atWord !== undefined) return atWord;
    const first = words.find((end) => end > from) ?? to;
    if (fits(whole.slice(from, first).trim())) return undefined;
    return upTo(
      [...GRAPHEMES.segment(whole.slice(0, first))].map(({ index }) => index),
    );
  };

  const kept = keptLink(whole, links);
  if (!kept) {
    return longest(0, whole.length, (end) => cutOff(0, end)) ?? "…";
  }

  const [start, end] = kept;
  const link = whole.slice(start, end);
  if (!fits(link)) {
    throw new RangeError(
      `The link alone is longer than the limit of ${max}. Use a place that allows longer text.`,
    );
  }
  const before = whole.slice(0, start).trimEnd();
  const gap = before && (whole.slice(before.length, start) || " ");
  const after = whole.slice(end);
  const wordsAfter = !ONLY_MARKS.test(after);

  if (wordsAfter) {
    const upToLink = whole.slice(0, end);
    const cut =
      longest(end, whole.length, (to) => upToLink + cutOff(end, to)) ??
      `${upToLink} …`;
    if (fits(cut)) return cut;
  }

  // Only the text before the link is left to shorten.
  const tail = wordsAfter ? " …" : after;
  const cut = longest(
    0,
    before.length,
    (to) => cutOff(0, to) + gap + link + tail,
  );
  const rest = before ? `…${gap}${link}` : link;
  // The last ones give up an "…", for limits with no room for it.
  return cut ?? [rest + tail, rest, link + tail].find(fits) ?? link;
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
