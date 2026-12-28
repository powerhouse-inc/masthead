/** How each text of a post is joined, and when it can still be changed. */
import type { PostState } from "../../lib/newsroom.js";
import {
  fieldsOf,
  isAlt,
  isPlace,
  isSaved,
  tagsIn,
  wordsOf,
  type Field,
} from "../../lib/words.js";
import type { Kept } from "./draft-types.js";
import { merge, type Joins, type Merged } from "./merge.js";

export type Texts = Record<string, string>;
export const textsOf = (state: PostState) => wordsOf(state) as Texts;
export const at = (all: Texts, field: Field) =>
  (all as Partial<Texts>)[field] ?? "";

const LINES = new Set<Field>(["title", "slug"]);
const joinsOf = (field: Field): Joins =>
  LINES.has(field) || isAlt(field) ? "line" : isPlace(field) ? "short" : "long";

const mergeTags = (base: string, mine: string, theirs: string): string => {
  const [was, my, their] = [base, mine, theirs].map(tagsIn);
  const kept = their.filter((tag) => my.includes(tag) || !was.includes(tag));
  const added = my.filter((tag) => !was.includes(tag) && !kept.includes(tag));
  return [...kept, ...added].join(", ");
};

export function mergeField(
  field: Field,
  base: string,
  mine: string,
  theirs: string,
): Merged {
  if (field !== "tags") return merge(base, mine, theirs, joinsOf(field));
  const text = isSaved(field, base, theirs)
    ? mine
    : isSaved(field, base, mine)
      ? theirs
      : mergeTags(base, mine, theirs);
  const moved = (offset: number) => Math.min(offset, text.length);
  return { text, base: theirs, theirs, joins: "line", clashes: [], moved };
}

/** Once it goes out, and in the archive, a post stays as it is. */
export const isLocked = ({ status }: PostState): boolean =>
  status === "PUBLISHING" || status === "PUBLISHED" || status === "ARCHIVED";

const IN_WORD = /[\p{L}\p{N}]/u;

/** Whether these words stand in the text, and not inside of longer ones. */
export function holds(text: string, words: string): boolean {
  const some = words.trim();
  if (some === "") return true;
  const [starts, ends] = [IN_WORD.test(some[0]), IN_WORD.test(some.at(-1)!)];
  for (let at = text.indexOf(some); at >= 0; at = text.indexOf(some, at + 1)) {
    const [before, after] = [
      text.charAt(at - 1),
      text.charAt(at + some.length),
    ];
    const isCut =
      (starts && IN_WORD.test(before)) || (ends && IN_WORD.test(after));
    if (!isCut) return true;
  }
  return false;
}

/**
 * Whether these words can go into the post without asking anybody: nobody has
 * changed what they were made from, and none of them have lost their place. What
 * was on its way may have arrived, and then it is one's own.
 */
export const fitsInto = (
  { mine, base, sent, leftovers }: Kept,
  server: Texts,
): boolean =>
  leftovers.length === 0 &&
  fieldsOf(mine).every((field) => {
    const theirs = at(server, field);
    const last = sent[field];
    return (
      isSaved(field, base[field], theirs) ||
      (last !== undefined && isSaved(field, last, theirs))
    );
  });

/** The texts that a device has kept and the post doesn't have. */
export const stillNewIn = (
  { mine, sent, leftovers }: Kept,
  server: Texts,
): Field[] => [
  ...fieldsOf(mine).filter((field) => {
    const theirs = at(server, field);
    const last = sent[field];
    const hasArrived =
      last !== undefined &&
      isSaved(field, last, theirs) &&
      isSaved(field, mine[field], last);
    return !isSaved(field, mine[field], theirs) && !hasArrived;
  }),
  ...leftovers.map(({ field }) => field),
];
