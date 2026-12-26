/**
 * How long a text is, how to shorten it, and where its link goes. Shared by the
 * API and the browser app.
 */
import twitterText from "twitter-text";

const LINK = "{link}";

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const WORDS = new Intl.Segmenter(undefined, { granularity: "word" });

/** Latin letters and their punctuation, of which each is a grapheme of its own. */
const SIMPLE = /^[\n\x20-\x7e\u00a0-\u02ff\u2010-\u2027]*$/;

export function countGraphemes(text: string): number {
  // Much faster, and a long text is counted for several channels at once.
  if (SIMPLE.test(text)) return text.length;
  return [...GRAPHEMES.segment(text)].length;
}

export const countCodePoints = (text: string) => Array.from(text).length;

/** A line as an email's subject has it: single spaces, none around it. */
export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * For platforms whose tags take no signs: C#, F# and C++ would all lose what
 * sets them apart.
 */
export const spellSigns = (tag: string) =>
  tag.replace(/(?<![\p{L}\p{N}])([cf])#/giu, "$1sharp").replaceAll("++", "pp");

/**
 * A module's `count` for a platform that counts graphemes and gives every link
 * the same length: `{link}` counts as that.
 */
export function countWithLink(linkLength: number): (text: string) => number {
  return (text) => {
    const parts = text.split(LINK);
    const links = (parts.length - 1) * linkLength;
    return parts.reduce((sum, part) => sum + countGraphemes(part), links);
  };
}

/** What every link weighs on X. */
const LINK_WEIGHT = 23;
/** As long as a link on X, and never part of an address beside it. */
const X_LINK = "·".repeat(LINK_WEIGHT);

/**
 * The length as X counts it, with `{link}` as the link that takes its place.
 * twitter-text doesn't know emoji newer than 2019 and would count their parts,
 * so each emoji is first replaced by a character of the same weight, 2.
 */
export function countX(text: string): number {
  const weighed = text
    .replaceAll(LINK, X_LINK)
    .replace(/\p{RGI_Emoji}/gv, "字")
    .normalize();
  // Every second part is a very long run. What stands around them is cut at
  // spaces, which no address and no weight reaches across.
  return weighed
    .split(LONG_RUN)
    .reduce(
      (sum, part, at) => sum + (at % 2 === 1 ? boundOf(part) : weigh(part)),
      0,
    );
}

const weigh = (text: string) => twitterText.parseTweet(text).weightedLength;

/**
 * A run without spaces up to this long is counted by twitter-text as it is.
 * Its search for addresses takes time by the square of the length, so it can't
 * be given longer ones, nor a part of one: cut off from what stands before it,
 * a part can hold a link that the whole doesn't.
 */
const LONG_RUN = /(?<!\S)(\S{2001,})/;

/** What Chinese, Japanese and Korean are written with, which ends a path. */
const WIDE = String.raw`\u3000-\u9fff\uac00-\ud7af\uff00-\uffef“”„«»`;
/**
 * An address whose start no other can reach: at the start of a run, or after
 * what no path holds. twitter-text then says whether it is a link.
 */
const OWN_ADDRESS = new RegExp(
  String.raw`(?<=^[([]*|[${WIDE}"<>])https?://[^/?#\s<>"]{1,255}(?:[/?#][^\s<>"${WIDE}]*)?`,
  "gi",
);
/** X takes a longer one as text. */
const MAX_ADDRESS = 4096;
/** Every link has a dot before the ending of its domain. */
const MAY_END_A_DOMAIN = /\.(?=[\p{L}\p{M}]{2})/gu;

const weights = new Map<string, number>();
function weightOf(sign: string): number {
  let weight = weights.get(sign);
  if (weight === undefined) weights.set(sign, (weight = weigh(sign)));
  return weight;
}

/**
 * For a very long run: never less than X counts. Each sign has its weight, and
 * every place that could be a link counts as one on top. It is exact where the
 * run has no dot before two letters, but for links that `OWN_ADDRESS` finds.
 */
function boundOf(run: string): number {
  let sum = 0;
  let from = 0;
  const signs = (to: number) => {
    const part = run.slice(from, to);
    for (const sign of part) sum += weightOf(sign);
    sum += (part.match(MAY_END_A_DOMAIN)?.length ?? 0) * LINK_WEIGHT;
  };
  for (const { index, 0: address } of run.matchAll(OWN_ADDRESS)) {
    if (address.length > MAX_ADDRESS) continue;
    const before = run.slice(Math.max(0, index - 1), index);
    const link = twitterText
      .extractUrlsWithIndices(before + address)
      .find(({ indices }) => indices[0] === before.length);
    if (!link) continue;
    signs(index);
    sum += LINK_WEIGHT;
    from = index + link.url.length;
  }
  signs(run.length);
  return sum;
}

type Range = [start: number, end: number];

/**
 * An address as far as space, `<`, `>`, a quote or CJK punctuation, with any
 * letters in it. twitter-text stops at many scripts.
 */
const ADDRESS =
  /https?:\/\/[^\s<>"“”„«»。、，．！？；：（）「」『』【】《》〈〉]+/gi;

/** Punctuation that may end an address. */
const NOT_AT_END = /[^\P{P}/\-_#@&%*]/u;

const OPENERS: Partial<Record<string, string>> = {
  ")": "(",
  "]": "[",
  "}": "{",
};

/** The address without the punctuation after it. A bracket it opened stays. */
function trimAddress(address: string): string {
  // How often each bracket stands in what is left. Counted once, as a long run
  // of them would else be read once for each of its signs.
  const left: Partial<Record<string, number>> = {};
  for (const sign of address) left[sign] = (left[sign] ?? 0) + 1;
  let end = address.length;
  while (end > 0 && NOT_AT_END.test(address[end - 1])) {
    const closer = address[end - 1];
    const opener = OPENERS[closer];
    if (opener !== undefined) {
      if ((left[opener] ?? 0) >= left[closer]!) break;
      left[closer]!--;
    }
    // An opener that goes has no more say over the brackets before it.
    else if (closer in left) left[closer]!--;
    end--;
  }
  return address.slice(0, end);
}

/** Where whole addresses stand, also those without a public domain. */
export const addressesIn = (text: string): Range[] =>
  [...text.matchAll(ADDRESS)].map(({ index, 0: match }) => [
    index,
    index + trimAddress(match).length,
  ]);

const HAS_HOST = /^https?:\/\/[^/?#]/i;

/**
 * Where the addresses with a host stand, for platforms that take marks.
 * `https://` alone leads nowhere.
 */
export const linksIn = (text: string) =>
  addressesIn(text).filter(([from, to]) => {
    const address = text.slice(from, to);
    return HAS_HOST.test(address) && URL.canParse(address);
  });

/** Where a text may not be cut: its links and `{link}`, in order. */
function unbreakable(text: string): Range[] {
  const ranges: Range[] = twitterText
    .extractUrlsWithIndices(text)
    .map(({ indices }) => indices);
  for (const { index, 0: match } of text.matchAll(/\{link\}/g)) {
    ranges.push([index, index + match.length]);
  }
  ranges.push(...addressesIn(text));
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
const ONLY_MARKS = /^(?:[\p{P}\p{S}\s]|\p{RGI_Emoji})*$/v;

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
  return cutTo(text, max, count, false);
}

/**
 * As `fit`, for a platform that gets the shortened text in any case: a link
 * that doesn't fit is cut away with what follows it. It never throws.
 */
export function shorten(
  text: string,
  max: number,
  count: (t: string) => number,
): string {
  return cutTo(text, max, count, true);
}

function cutTo(
  text: string,
  max: number,
  count: (t: string) => number,
  mayDropLink: boolean,
): string {
  if (count(text) <= max) return text;
  const whole = text.trimEnd();
  if (count(whole) <= max) return whole;

  const links = unbreakable(whole);
  const words = wordEnds(whole);
  const fits = (candidate: string) => count(candidate) <= max;

  /** `whole` from `from` to `to`, cut there, with its "…". */
  const cutOff = (from: number, to: number) => {
    const part = whole
      .slice(from, to)
      .replace(/(?<![\s.,;:\-–—])[\s.,;:\-–—]+$/, "");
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
    // Searched by halves, as this runs with every keystroke. Where a longer
    // cut counts for less, a shorter one may be found, but always one that fits.
    const upTo = (ends: readonly number[]) => {
      const cuts = ends.filter(
        (end) =>
          end > from &&
          end < to &&
          !links.some(([start, stop]) => start < end && end < stop),
      );
      let best: string | undefined;
      let low = 0;
      let high = cuts.length - 1;
      while (low <= high) {
        const middle = Math.floor((low + high) / 2);
        const candidate = render(cuts[middle]);
        if (fits(candidate)) {
          best = candidate;
          low = middle + 1;
        } else high = middle - 1;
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

  let kept = keptLink(whole, links);
  if (kept && mayDropLink && !fits(whole.slice(...kept))) kept = undefined;
  if (!kept) {
    const cut = longest(0, whole.length, (end) => cutOff(0, end));
    return cut ?? (fits("…") ? "…" : "");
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

/** The beginning of an address that goes on, such as `https://a.de/?to=`. */
const ADDRESS_BEFORE = /https?:\/\/[^\s<>()[\]"'`]*$/i;
/** So far back it is looked for. Nobody's address is longer. */
const LONGEST_ADDRESS = 2000;

/**
 * Puts the address wherever the text says `{link}`. Inside another address, such
 * as one for sharing, it is encoded: its `&` would end it there.
 */
export function fillLink(text: string, url: string): string {
  if (!/^https?:\/\/\S+$/i.test(url) || !URL.canParse(url)) {
    throw new Error("Enter a link that starts with http:// or https://.");
  }
  const filled = text.replaceAll(LINK, (_, at: number) =>
    ADDRESS_BEFORE.test(text.slice(Math.max(0, at - LONGEST_ADDRESS), at))
      ? encodeURIComponent(url)
      : url,
  );
  if (filled.includes(LINK)) {
    throw new Error(`The link may not contain ${LINK}. Enter another one.`);
  }
  return filled;
}
