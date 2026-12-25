/**
 * Where addresses stand in a plain text. There are two ways to look: `plainIn`
 * finds what an app would make a link of, and `allIn` also what a person could
 * put together to one. That finds too much rather than too little, because
 * somebody looks at each, and nothing is ever cut out of a text for it.
 */
import twitterText from "twitter-text";
import { addressesIn } from "../../../lib/text.js";

type Range = [start: number, end: number];

export interface Address {
  /** As it stands in the text. */
  raw: string;
  /** The same on one line, without characters that nobody sees. */
  shown: string;
  /** Whether it only becomes an address in somebody's head or browser. */
  isDisguised: boolean;
}

/** A letter, a digit or a hyphen, of any script. */
const W = String.raw`[\p{L}\p{N}\p{M}\-]`;
/** What an address can go on with. */
const REST = String.raw`[^\s<>"“”„«»]`;
/** A path, or more than the question mark that ends a sentence. */
const AFTER = String.raw`(?:\/${REST}*|[?#][\p{L}\p{N}_=&%]${REST}*)`;
const PORT = String.raw`:\d{1,5}`;
const PATH = `(?:${PORT})?${AFTER}?`;
/** The last part of a name: Latin letters, or those of one other script. */
const LAST = String.raw`(?:xn--[a-z0-9\-]{1,59}|[a-z]{2,63})(?![a-z0-9])|(?:(?![a-z])[\p{L}\p{M}]){2,63}`;
/** Full stops that browsers take for a dot. */
const STOP = "[.\u3002\uFF0E\uFF61\u2024]";
/** The pointer to a post isn't a name that ends in .link. */
const NOT_IN_BIO = "(?!link in bio)";

const pattern = (source: string) => new RegExp(source, "giu");

/** Addresses with a scheme, a path or a port, and by e-mail. */
const PLAIN = [
  // Any scheme, such as ftp://.
  pattern(
    String.raw`(?<![\p{L}\p{N}])\p{L}[\p{L}\p{N}+.\-]{1,20}:\/\/${REST}+`,
  ),
  // Without one, by a path or port: evil.example/login or 192.0.2.1/login.
  pattern(
    String.raw`(?<![\p{L}\p{N}@.\-])(?:[\p{L}\p{N}][\p{L}\p{N}\-]{0,62}\.)+\p{L}[\p{L}\p{N}\-]{1,62}(?:(?:${PORT})?${AFTER}|${PORT})`,
  ),
  /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\/[^\s<>"]*/g,
  pattern(String.raw`(?<![\p{L}\p{N}@.\-])www\.${REST}+`),
  /(?<![\w.+-])[\w.+-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63})+/gu,
];

/** Any name with a dot in it, whether or not its end is known, and any IP. */
const NAMES = [
  pattern(`(?:${W}{1,63}\\.){1,10}(?<last>${LAST})${PATH}`),
  /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/g,
];

/** What takes some work to read as an address. `last` has to be a known end. */
const DISGUISED = [
  // evil。com
  pattern(`(?:${W}{1,63}${STOP}){1,10}(?<last>${LAST})${PATH}`),
  // evil[.]com, evil (dot) com
  pattern(
    String.raw`${W}{1,63}[ \t]{0,3}[\[({<][ \t]{0,3}(?:${STOP}|dot)[ \t]{0,3}[\])}>][ \t]{0,3}${W}{2,63}(?:\.${W}{2,63}){0,5}${PATH}`,
  ),
  // evil dot com, evil-dot-com
  pattern(
    String.raw`${W}{1,63}(?:[\s\-_*]{1,3}dot[\s\-_*]{1,3}${W}{1,63}){0,3}[\s\-_*]{1,3}dot[\s\-_*]{1,3}(?<last>${LAST})${PATH}`,
  ),
  // evil .com, and evil at the end of a line with .com on the next one
  pattern(
    String.raw`${W}{1,63}\s{1,3}\.[ \t]{0,3}${NOT_IN_BIO}(?<last>${LAST})${PATH}`,
  ),
  // evil. at the end of a line with com on the next one
  pattern(
    String.raw`${W}{1,63}\.[ \t]{0,3}\n[ \t]{0,3}${NOT_IN_BIO}(?<low>${LAST})${PATH}`,
  ),
  // evil. com/login
  pattern(
    String.raw`${W}{1,63}\.[ \t]{1,3}(?<low>${LAST})(?:${PORT})?${AFTER}`,
  ),
];

/** The ends of names that twitter-text knows, such as `com` and `рф`. */
const ENDS = new Set(
  [twitterText.regexen.validGTLD, twitterText.regexen.validCCTLD].flatMap(
    ({ source }) => source.match(/[\p{L}\p{M}]{2,}/gu) ?? [],
  ),
);
const OTHER_ENDS = [...ENDS].filter((end) => /[^a-z]/i.test(end));

/** Known, or for a script without spaces: starts with one that is known. */
const isEnd = (last: string) =>
  ENDS.has(last.toLowerCase()) ||
  OTHER_ENDS.some((end) => last.startsWith(end));

/** Scripts whose words follow each other without a space. */
const UNSPACED =
  /^[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}\p{scx=Lao}\p{scx=Khmer}\p{scx=Myanmar}]/u;

const LONGEST_WORD = 1_000;

/**
 * Addresses by the names that exist, such as booking.com. twitter-text takes
 * far too long for a long text full of dots, so it gets one word at a time. A
 * word that is too long even so counts as an address, to be safe.
 */
const byName = (text: string): Range[] =>
  [...text.matchAll(/\S+/g)].flatMap(({ index, 0: word }): Range[] => {
    if (!/[^.]\.[^.]/.test(word)) return [];
    if (word.length > LONGEST_WORD) return [[index, index + word.length]];
    return twitterText
      .extractUrlsWithIndices(word)
      .map(({ indices: [start, end] }) => [index + start, index + end]);
  });

/** Where the patterns match, without the punctuation at the end. */
const matches = (
  text: string,
  patterns: readonly RegExp[],
  isWanted: (groups: Record<string, string | undefined>) => boolean = () =>
    true,
): Range[] =>
  patterns.flatMap((one) =>
    [...text.matchAll(one)]
      .filter(({ groups }) => isWanted(groups ?? {}))
      .map(({ index, 0: match }): Range => {
        const address = match.replace(/[.,;:!?'"’…)\]}*_]+$/u, "");
        return [index, index + address.length];
      }),
  );

const plainRanges = (text: string): Range[] => [
  ...byName(text),
  ...addressesIn(text),
  ...matches(text, PLAIN),
];

/** Whether an app would make a link of something in this text. */
export const hasPlain = (text: string): boolean => plainRanges(text).length > 0;

/** Characters that nobody sees, such as a zero-width space. */
const INVISIBLE =
  /^(?:\p{Cf}|\p{Variation_Selector}|[\u115F\u1160\u3164]|\u034F)$/u;

/** A text without them, and where each character of it was. */
function visible(text: string) {
  let clean = "";
  const places: number[] = [];
  let at = 0;
  for (const character of text) {
    for (let unit = 0; unit < character.length; unit++) {
      if (INVISIBLE.test(character)) continue;
      clean += character[unit];
      places.push(at + unit);
    }
    at += character.length;
  }
  return { clean, places };
}

/** Every address in a text, in order, also those in disguise. */
export function allIn(text: string): Address[] {
  const { clean, places } = visible(text);
  const plain = [
    ...plainRanges(clean),
    ...matches(
      clean,
      NAMES,
      // Without spaces, any two sentences would look like a name.
      ({ last }) => !last || !UNSPACED.test(last) || isEnd(last),
    ),
  ].map((range) => ({ range, isDisguised: false }));
  const disguised = matches(
    clean,
    DISGUISED,
    ({ last, low }) =>
      (last === undefined || isEnd(last)) &&
      // After a full stop, a sentence starts with a capital letter.
      (low === undefined || (isEnd(low) && low === low.toLowerCase())),
  ).map((range) => ({ range, isDisguised: true }));

  const merged: { range: Range; isDisguised: boolean }[] = [];
  // The plain ones first, so that evil.com isn't in disguise by itself.
  const all = [...plain, ...disguised].toSorted(
    (a, b) => a.range[0] - b.range[0],
  );
  for (const { range, isDisguised } of all) {
    const last = merged.at(-1);
    if (last && range[0] < last.range[1]) {
      // One that a plain address covers whole says nothing new.
      last.isDisguised ||= isDisguised && range[1] > last.range[1];
      last.range[1] = Math.max(last.range[1], range[1]);
    } else merged.push({ range: [...range], isDisguised });
  }
  return merged.map(({ range: [start, end], isDisguised }) => {
    const raw = text.slice(places[start], places[end - 1] + 1);
    const seen = clean.slice(start, end);
    return {
      raw,
      shown: seen.replace(/\s+/g, " "),
      isDisguised: isDisguised || raw !== seen,
    };
  });
}
