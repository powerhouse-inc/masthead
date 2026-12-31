/**
 * Who wrote which words. A post doesn't say it, but its history does: every
 * change names who made it. So a newsroom goes through the changes and keeps
 * this beside the text, and a screen adds what isn't saved yet.
 */
import type { GlobalStateOf } from "document-model";
import type { Post } from "../document-models/post/index.js";
import { wordsFrom } from "./ink.js";
import { fieldsOf, wordsOf, type Field, type Words } from "./words.js";

type PostState = GlobalStateOf<typeof Post>;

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

/**
 * The stretches after a change: new words are of whoever made it, or of nobody
 * if that isn't known.
 */
export function writtenBy(
  stretches: readonly Stretch[],
  was: string,
  text: string,
  by: string | null,
): Stretch[] {
  const next: Stretch[] = [];
  const add = (who: string | null, length: number) => {
    const last = next.at(-1);
    if (last && last.by === who) last.length += length;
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
  by: string | null,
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

/** Whether these can be the authors of this text: each character has one. */
export const fits = (authors: Authors, words: Words): boolean =>
  fieldsOf(words).every((field) => {
    const stretches = authors[field] ?? [];
    const length = stretches.reduce((sum, one) => sum + one.length, 0);
    return length === (words[field] ?? "").length;
  });

/** Whether there are words that nobody is named for. */
export const hasGap = (authors: Authors): boolean =>
  Object.values(authors).some((all) => all?.some(({ by }) => by === null));

/** Whose words a post holds, and who made the last change that counts. */
export interface Writers {
  authors: Authors;
  /** Of something that an approval covers, or of the brief. */
  changedBy: string | null;
}

/** Of a post that nobody has written in yet. */
export const NOBODY: Writers = { authors: {}, changedBy: null };

/**
 * The same after one action, given the post before and after it. Whoever goes
 * through the history has to call it for each one: two at once would look like
 * one change, and give other stretches. What a post begins with is all by
 * whoever sets it up.
 */
export function writersAfter(
  writers: Writers,
  before: PostState,
  now: PostState,
  { input }: { input: unknown },
): Writers {
  const { by } = Object(input) as { by?: { id: string } | null };
  const isNew = before.publicationId === null;
  const isChange =
    isNew ||
    now.contentRevision !== before.contentRevision ||
    now.brief !== before.brief ||
    now.destinations !== before.destinations;
  if (!by || !isChange) return writers;
  return {
    authors: authorsAfter(
      writers.authors,
      isNew ? {} : wordsOf(before),
      wordsOf(now),
      by.id,
    ),
    changedBy: by.id,
  };
}
