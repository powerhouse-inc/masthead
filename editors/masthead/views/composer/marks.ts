/** A text in the parts that look different, for the layer below the typing. */
import type { Stretch } from "../../lib/authors.js";
import { ink } from "../../lib/ink.js";

export interface Mark {
  text: string;
  /** Not approved. */
  fresh: boolean;
  /** Who wrote it, for words that aren't approved. */
  by: string | null;
  /** Approved words stood before this and are gone. */
  cut: boolean;
  /** Beyond what the place takes. */
  over: boolean;
  /** `{link}`, where the main post's link goes. */
  link: boolean;
}

export interface MarksOf {
  /** What is approved in its place, or null if nothing is. */
  approved: string | null;
  /** Whether new words are told from approved ones at all. */
  isMarked: boolean;
  authors: readonly Stretch[];
  /** Where it gets too long. */
  over: number | null;
  /** Whether `{link}` means something here. */
  hasLink: boolean;
}

/** The places at which one of these begins. */
function* startsOf(authors: readonly Stretch[]) {
  let at = 0;
  for (const { by, length } of authors) {
    yield { at, by };
    at += length;
  }
}

export function marksOf(text: string, options: MarksOf): Mark[] {
  const { approved, isMarked, authors, over, hasLink } = options;
  const parts = isMarked
    ? ink(text, approved)
    : text
      ? [{ text, fresh: false, gone: "" }]
      : [];
  const cuts = new Set<number>([0, text.length]);
  const fresh: { at: number; fresh: boolean; cut: boolean }[] = [];
  let at = 0;
  for (const part of parts) {
    const cut = part.gone.trim() !== "" && !part.fresh;
    fresh.push({ at, fresh: part.fresh, cut });
    cuts.add(at);
    at += part.text.length;
  }
  const writers = [...startsOf(isMarked ? authors : [])];
  for (const { at: start } of writers) cuts.add(Math.min(start, text.length));
  const links = new Set<number>();
  if (hasLink) {
    for (const { index, 0: link } of text.matchAll(/\{link\}/g)) {
      links.add(index);
      cuts.add(index).add(index + link.length);
    }
  }
  if (over !== null) cuts.add(over);

  const marks: Mark[] = [];
  const all = [...cuts].sort((one, other) => one - other);
  let [part, writer] = [0, 0];
  for (const [index, start] of all.entries()) {
    const end = all.at(index + 1);
    if (end === undefined || end === start) continue;
    while (fresh[part + 1]?.at <= start) part++;
    while (writers[writer + 1]?.at <= start) writer++;
    const { fresh: isFresh = false, cut = false } = fresh.at(part) ?? {};
    const mark = {
      text: text.slice(start, end),
      fresh: isFresh,
      by: isFresh ? (writers.at(writer)?.by ?? null) : null,
      cut: cut && fresh[part].at === start,
      over: over !== null && start >= over,
      link: links.has(start),
    };
    const last = marks.at(-1);
    const isSame =
      last?.fresh === mark.fresh &&
      last.by === mark.by &&
      last.over === mark.over &&
      !last.link &&
      !mark.link &&
      !mark.cut;
    if (isSame) last.text += mark.text;
    else marks.push(mark);
  }
  return marks;
}

/** Line by line, so that a key draws one line again and not the whole text. */
export function linesOf(marks: readonly Mark[]): Mark[][] {
  const lines: Mark[][] = [[]];
  for (const mark of marks) {
    const [first, ...rest] = mark.text.split("\n");
    if (first || rest.length === 0)
      lines.at(-1)!.push({ ...mark, text: first });
    for (const text of rest) {
      lines.push(text ? [{ ...mark, text, cut: false }] : []);
    }
  }
  return lines;
}

export const isSameLine = (one: readonly Mark[], other: readonly Mark[]) =>
  one.length === other.length &&
  one.every((mark, index) => {
    const next = other[index];
    return (
      mark.text === next.text &&
      mark.fresh === next.fresh &&
      mark.by === next.by &&
      mark.cut === next.cut &&
      mark.over === next.over &&
      mark.link === next.link
    );
  });

/** How many new words are whose, most first. */
export function newWordsBy(marks: readonly Mark[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const { text, fresh, by } of marks) {
    if (!fresh || by === null) continue;
    const words = text.match(/\S+/g)?.length ?? 0;
    if (words > 0) counts.set(by, (counts.get(by) ?? 0) + words);
  }
  return [...counts].sort(([, one], [, other]) => other - one);
}
