/**
 * Which words of a text are new since the last approval. The app shows approved
 * words in black and the others in blue, so a wrong answer has to err on the
 * side of blue: a black word is always one that was approved, in that order.
 */
import type { PostState } from "./newsroom.js";

export interface Ink {
  text: string;
  /** Not in the approved text. */
  fresh: boolean;
  /** Right before this, approved words are gone and nothing took their place. */
  cut: boolean;
}

/**
 * Words with the space after them. `{link}` stands alone, and so does each
 * character of scripts that write no spaces.
 */
const TOKENS =
  /^\s+|\{link\}\s*|[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Thai}]\s*|(?:(?!\{link\})[^\s\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Thai}])+\s*/gu;

const tokensOf = (text: string): string[] => text.match(TOKENS) ?? [];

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

/**
 * The text in parts that are approved or new. `approved` is the text of the
 * last approval, or null if there was none.
 */
export function ink(text: string, approved: string | null): Ink[] {
  if (text === approved || approved === null) {
    return text ? [{ text, fresh: approved === null, cut: false }] : [];
  }
  const after = tokensOf(text);
  const before = tokensOf(approved);
  const numbers = new Map<string, number>();
  const numbered = (tokens: string[]) =>
    Int32Array.from(tokens, (token) => {
      // More space around a word doesn't make it a new one.
      const word = token.trim();
      const number = numbers.get(word) ?? numbers.size;
      numbers.set(word, number);
      return number;
    });
  const place = pairUp(numbered(before), numbered(after));

  const parts: Ink[] = [];
  /** The approved word after the last one that is still here. */
  let next = 0;
  let afterFresh = false;
  for (const [index, token] of after.entries()) {
    const fresh = place[index] < 0;
    const cut = !fresh && !afterFresh && place[index] > next;
    const last = parts.at(-1);
    if (last && last.fresh === fresh && !cut) last.text += token;
    else parts.push({ text: token, fresh, cut });
    if (!fresh) next = place[index] + 1;
    afterFresh = fresh;
  }
  if (next < before.length && !afterFresh) {
    parts.push({ text: "", fresh: false, cut: true });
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
