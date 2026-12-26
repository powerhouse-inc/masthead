/**
 * Which words of a text are new since the last approval. The app shows approved
 * words in black and the others in blue, so a wrong answer has to err on the
 * side of blue: a black word is always one that was approved, in that order.
 */
import type { GlobalStateOf } from "document-model";
import type { Post } from "../document-models/post/index.js";

type PostState = GlobalStateOf<typeof Post>;

export interface Ink {
  text: string;
  /** Not in the approved text. */
  fresh: boolean;
  /**
   * The approved words that stood right before this and are gone, or that the
   * fresh ones took the place of. Empty if there are none.
   */
  gone: string;
}

/**
 * Line breaks, `{link}`, and words with the space after them. In scripts that
 * write no spaces each character is a word.
 */
const TOKENS =
  /[^\S\n]*\n\s*|\{link\}[^\S\n]*|[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Thai}][^\S\n]*|(?:(?!\{link\})[^\s\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Thai}])+[^\S\n]*|[^\S\n]+/gu;

const tokensOf = (text: string): string[] => text.match(TOKENS) ?? [];

/** What makes two of them the same: more space around a word doesn't matter. */
const meaningOf = (token: string): string =>
  token.includes("\n") ? token.replace(/[^\n]/g, "") : token.trim();

/** More cells than this take too long at every keystroke. */
const MAX_CELLS = 1_000_000;
/** Up to this many, the exact way is the fastest. */
const FEW_CELLS = 20_000;

/** Pairs words of two texts, given as numbers, in the order of both. */
function pairUp(before: Int32Array, after: Int32Array): Int32Array {
  /** For each word of `after`, its place in `before`, or -1 if it is new. */
  const place = new Int32Array(after.length).fill(-1);

  function match(a0: number, a1: number, b0: number, b1: number) {
    while (a0 < a1 && b0 < b1 && before[a0] === after[b0]) place[b0++] = a0++;
    while (a0 < a1 && b0 < b1 && before[a1 - 1] === after[b1 - 1]) {
      place[--b1] = --a1;
    }
    const cells = (a1 - a0) * (b1 - b0);
    if (cells === 0) return;
    if (cells <= FEW_CELLS) return matchAll(a0, a1, b0, b1);
    const anchors = anchorsIn(a0, a1, b0, b1);
    if (anchors.length === 0) {
      // Too much changed to compare: then all of it is new.
      if (cells <= MAX_CELLS) matchAll(a0, a1, b0, b1);
      return;
    }
    let [a, b] = [a0, b0];
    for (const [nextA, nextB] of anchors) {
      match(a, nextA, b, nextB);
      place[nextB] = nextA;
      [a, b] = [nextA + 1, nextB + 1];
    }
    match(a, a1, b, b1);
  }

  /** The longest common sequence, by the length that remains from each pair. */
  function matchAll(a0: number, a1: number, b0: number, b1: number) {
    const width = b1 - b0 + 1;
    const left = new Uint16Array((a1 - a0 + 1) * width);
    for (let a = a1 - 1; a >= a0; a--) {
      for (let b = b1 - 1; b >= b0; b--) {
        const cell = (a - a0) * width + (b - b0);
        left[cell] =
          before[a] === after[b]
            ? left[cell + width + 1] + 1
            : Math.max(left[cell + width], left[cell + 1]);
      }
    }
    let [a, b] = [a0, b0];
    while (a < a1 && b < b1) {
      const cell = (a - a0) * width + (b - b0);
      if (before[a] === after[b]) place[b++] = a++;
      else if (left[cell + 1] >= left[cell + width]) b++;
      else a++;
    }
  }

  /** Words that each part has exactly once, as many as keep their order. */
  function anchorsIn(a0: number, a1: number, b0: number, b1: number) {
    const MANY = -2;
    const inBefore = new Map<number, number>();
    for (let a = a0; a < a1; a++) {
      inBefore.set(before[a], inBefore.has(before[a]) ? MANY : a);
    }
    const inAfter = new Map<number, number>();
    for (let b = b0; b < b1; b++) {
      inAfter.set(after[b], inAfter.has(after[b]) ? MANY : b);
    }
    const pairs: [a: number, b: number][] = [];
    for (const [word, b] of inAfter) {
      const a = inBefore.get(word);
      if (b >= 0 && a !== undefined && a >= 0) pairs.push([a, b]);
    }
    return longestRise(pairs);
  }

  match(0, before.length, 0, after.length);
  return place;
}

/** The longest run of pairs, already in the order of `b`, in which `a` rises. */
function longestRise(pairs: [a: number, b: number][]): [number, number][] {
  /** The pair that ends the lowest run of each length, and what precedes it. */
  const ends: number[] = [];
  const previous = new Int32Array(pairs.length).fill(-1);
  for (const [index, [a]] of pairs.entries()) {
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (pairs[ends[middle]][0] < a) low = middle + 1;
      else high = middle;
    }
    if (low > 0) previous[index] = ends[low - 1];
    ends[low] = index;
  }
  const run: [number, number][] = [];
  for (let at = ends.at(-1) ?? -1; at >= 0; at = previous[at]) {
    run.push(pairs[at]);
  }
  return run.reverse();
}

/** Whether a line begins here, so that no word reaches across. */
const startsLine = (text: string, at: number) =>
  text[at - 1] === "\n" && at < text.length && !/\s/.test(text[at]);

/**
 * How many lines at the start and at the end are the same, in characters. Only
 * what lies between has to be compared, and while somebody types that is a line
 * or two of a long text.
 */
function sameEnds(old: string, text: string): [start: number, end: number] {
  const most = Math.min(old.length, text.length);
  let start = 0;
  while (start < most && old[start] === text[start]) start++;
  // The same as far as here, but a word may go on.
  if (start > 0) start--;
  while (start > 0 && !startsLine(text, start)) start--;
  let end = 0;
  while (
    end < most - start &&
    old[old.length - 1 - end] === text[text.length - 1 - end]
  ) {
    end++;
  }
  if (end > 0) end--;
  while (
    end > 0 &&
    !(startsLine(text, text.length - end) && startsLine(old, old.length - end))
  ) {
    end--;
  }
  return [start, end];
}

/** The words of two texts, and for each new one which of the old it was. */
function compared(old: string, text: string) {
  const [before, after] = [tokensOf(old), tokensOf(text)];
  const numbers = new Map<string, number>();
  const numbered = (tokens: string[]) =>
    Int32Array.from(tokens, (token) => {
      const meaning = meaningOf(token);
      const number = numbers.get(meaning) ?? numbers.size;
      numbers.set(meaning, number);
      return number;
    });
  return { before, after, place: pairUp(numbered(before), numbered(after)) };
}

/**
 * The text in parts, and where each stood in the old one, or -1 if it is new.
 * A part is a word, or all the lines at one end that are the same.
 */
export function wordsFrom(
  old: string,
  text: string,
): { word: string; from: number }[] {
  const [start, end] = sameEnds(old, text);
  const { before, after, place } = compared(
    old.slice(start, old.length - end),
    text.slice(start, text.length - end),
  );
  let sum = start;
  const starts = before.map((word) => (sum += word.length) - word.length);
  const words = after.map((word, index) => ({
    word,
    from: place[index] < 0 ? -1 : starts[place[index]],
  }));
  return [
    { word: text.slice(0, start), from: 0 },
    ...words,
    { word: text.slice(text.length - end), from: old.length - end },
  ].filter(({ word }) => word !== "");
}

/**
 * The text in parts that are approved or new. `approved` is the text of the
 * last approval, or null if there was none.
 */
export function ink(text: string, approved: string | null): Ink[] {
  if (text === approved || approved === null) {
    return text ? [{ text, fresh: approved === null, gone: "" }] : [];
  }
  const [start, end] = sameEnds(approved, text);
  const { before, after, place } = compared(
    approved.slice(start, approved.length - end),
    text.slice(start, text.length - end),
  );
  const parts: Ink[] =
    start > 0 ? [{ text: text.slice(0, start), fresh: false, gone: "" }] : [];
  /** The approved word after the last one that is still here. */
  let next = 0;
  for (const [index, token] of after.entries()) {
    const fresh = place[index] < 0;
    let last = parts.at(-1);
    let gone = "";
    if (!fresh) {
      gone = before.slice(next, place[index]).join("");
      next = place[index] + 1;
      if (last?.fresh) {
        // The new words took their place.
        last.gone = gone;
        gone = "";
        last = undefined;
      }
    }
    if (last && last.fresh === fresh && gone === "") last.text += token;
    else parts.push({ text: token, fresh, gone });
  }
  const rest = before.slice(next).join("");
  const last = parts.at(-1);
  if (last?.fresh) last.gone = rest;
  else if (rest !== "") parts.push({ text: "", fresh: false, gone: rest });
  if (end > 0) {
    const same = text.slice(text.length - end);
    const before = parts.at(-1);
    if (before && !before.fresh) before.text += same;
    else parts.push({ text: same, fresh: false, gone: "" });
  }
  return parts;
}

/**
 * Whether the app tells new words from approved ones. A first draft is written
 * in black: until somebody is asked to read it, there is nothing to tell.
 */
export const isMarked = ({
  status,
  reviews,
}: {
  status: PostState["status"];
  reviews: readonly unknown[];
}): boolean => reviews.length > 0 || (status !== "IDEA" && status !== "DRAFT");
