/**
 * Who wrote which words. A post doesn't say it, but its history does: every
 * change names who made it. So a newsroom goes through the changes and keeps
 * this beside the text, and a screen adds what isn't saved yet.
 */
import { wordsFrom } from "./ink.js";
import { fieldsOf, type Field, type Words } from "./words.js";

/**
 * So many characters in a row by the same person. Null if nobody can tell,
 * because the history isn't known that far back: such words stay unnamed.
 */
export interface Stretch {
  by: string | null;
  length: number;
}

/** For each text, whose it is from its first character to its last. */
export type Authors = Readonly<Partial<Record<Field, readonly Stretch[]>>>;

/** The stretches after a change: new words are of whoever made it. */
export function writtenBy(
  stretches: readonly Stretch[],
  was: string,
  text: string,
  by: string,
): Stretch[] {
  const next: Stretch[] = [];
  const add = (who: string | null, length: number) => {
    const last = next.at(-1);
    if (last?.by === who) last.length += length;
    else if (length > 0) next.push({ by: who, length });
  };
  let [index, end] = [0, stretches.at(0)?.length ?? 0];
  for (const { word, from } of wordsFrom(was, text)) {
    if (from < 0) {
      add(by, word.length);
      continue;
    }
    // What was kept is in its old order, and may be of several people.
    for (let at = 0; at < word.length;) {
      while (from + at >= end && index < stretches.length - 1) {
        end += stretches[++index].length;
      }
      // A word can have more space after it now than the whole text had.
      const isKnown = from + at < end || from + at >= was.length;
      const rest = word.length - at;
      const part = from + at < end ? Math.min(end - from - at, rest) : rest;
      add(isKnown ? (stretches.at(index)?.by ?? null) : null, part);
      at += part;
    }
  }
  return next;
}

/** The authors after somebody has turned one text of a post into another. */
export function authorsAfter(
  authors: Authors,
  was: Words,
  now: Words,
  by: string,
): Authors {
  const next: Partial<Record<Field, readonly Stretch[]>> = {};
  for (const field of fieldsOf(now)) {
    const [before = "", text = ""] = [was[field], now[field]];
    const stretches = authors[field] ?? [];
    next[field] =
      before === text ? stretches : writtenBy(stretches, before, text, by);
  }
  return next;
}
