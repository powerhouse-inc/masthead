/**
 * What of the new things in a post a reviewer has had on the screen. Approving
 * says yes to all of it, so all of it has to be shown before, line by line.
 */
import { countWords } from "../../lib/count-words.js";
import { ink } from "../../lib/ink.js";
import type { PostDoc } from "../../lib/newsroom.js";
import type { NewPart, WhatIsNew } from "../../lib/what-is-new.js";
import type { Field } from "../../lib/words.js";
import { marksOf, newWordsBy } from "./marks.js";

/** Something that is on the screen or not: a line, an image, a place. */
export interface Unit {
  /** The same as long as it says the same. */
  key: string;
  /** Which line of the text it is, or null for what has no lines. */
  line: number | null;
  newWords: number;
}

/** The new words of each line that has some, or that lacks some. */
function newByLine(text: string, approved: string | null) {
  const lines = new Map<number, number>();
  let line = 0;
  for (const part of ink(text, approved)) {
    const rows = part.text.split("\n");
    if (part.gone.trim() !== "") {
      // Beside the first word that stands where they stood.
      const first = rows.findIndex((row) => row.trim() !== "");
      const at = line + Math.max(0, first);
      lines.set(at, lines.get(at) ?? 0);
    }
    for (const [index, row] of rows.entries()) {
      if (!part.fresh || row.trim() === "") continue;
      const at = line + index;
      lines.set(at, (lines.get(at) ?? 0) + countWords(row));
    }
    line += rows.length - 1;
  }
  return lines;
}

/** The numbers of the lines on which something new can be seen. */
export const newLines = (text: string, approved: string | null): number[] => [
  ...newByLine(text, approved).keys(),
];

const known = new WeakMap<NewPart, Unit[]>();

/** All that has to be seen of a part. */
export function unitsOf(part: NewPart): Unit[] {
  const before = known.get(part);
  if (before) return before;
  const { key, what, text, approved } = part;
  const units: Unit[] = [];
  const isFile = key.startsWith("file:");
  // A teaser made from the title isn't shown in lines.
  if (key.startsWith("made:")) {
    units.push({ key: `${key}\n${text}`, line: null, newWords: part.newWords });
  } else {
    if (what !== null || (isFile && approved === null)) {
      units.push({ key: `${key}\n${what}`, line: null, newWords: 0 });
    }
    const rows = text.split("\n");
    const times = new Map<string, number>();
    const nth = rows.map((row) => {
      const count = times.get(row) ?? 0;
      times.set(row, count + 1);
      return count;
    });
    for (const [line, newWords] of newByLine(text, approved)) {
      const same = `${key}\n${nth[line]}\n${rows[line]}`;
      units.push({ key: same, line, newWords });
    }
  }
  known.set(part, units);
  return units;
}

/** What one person has seen of one post, as long as the app is open. */
export class ReadMarks {
  private readonly keys = new Set<string>();
  private readonly watchers = new Set<() => void>();
  /** Another number each time that something is added. */
  count = 0;

  has = (key: string) => this.keys.has(key);

  add(keys: readonly string[]) {
    const fresh = keys.filter((key) => !this.keys.has(key));
    if (fresh.length === 0) return;
    for (const key of fresh) this.keys.add(key);
    this.count++;
    for (const watcher of this.watchers) watcher();
  }

  subscribe = (watcher: () => void) => {
    this.watchers.add(watcher);
    return () => void this.watchers.delete(watcher);
  };
}

export const isRead = (part: NewPart, marks: Pick<ReadMarks, "has">) =>
  unitsOf(part).every(({ key }) => marks.has(key));

export interface ToRead {
  part: NewPart;
  /** The new words in it that haven't been on the screen. */
  newWords: number;
}

/** The next part to read, from the open tab on, or null if all were shown. */
export function nextToRead(
  parts: readonly NewPart[],
  marks: Pick<ReadMarks, "has">,
  openId: string | null = null,
): ToRead | null {
  const here = parts.findIndex(({ channelId }) => channelId === openId);
  // The title is in sight on every tab.
  const title = parts.filter(({ key }) => key === "title");
  const order = [
    ...title,
    ...parts.slice(Math.max(0, here)),
    ...parts.slice(0, Math.max(0, here)),
  ];
  const part = order.find((one) => !isRead(one, marks));
  if (!part) return null;
  const left = unitsOf(part).filter(({ key }) => !marks.has(key));
  return {
    part,
    newWords: left.reduce((sum, { newWords }) => sum + newWords, 0),
  };
}

/** A place to stop at: new lines that stand together. */
export interface Stop {
  part: NewPart;
  units: readonly Unit[];
}

/** One after the other, for whoever goes through all that is new. */
export const stopsOf = (parts: readonly NewPart[]): Stop[] =>
  parts.flatMap((part) => {
    const rows = part.text.split("\n");
    const groups: Unit[][] = [];
    let last: number | null = null;
    for (const unit of unitsOf(part)) {
      const { line } = unit;
      const isNext =
        line !== null &&
        last !== null &&
        rows.slice(last + 1, line).every((row) => row.trim() === "");
      if (isNext) groups.at(-1)!.push(unit);
      else groups.push([unit]);
      last = line;
    }
    return groups.map((units) => ({ part, units }));
  });

/** The first part with new words of this person, the open tab's first of all. */
export function partOf(
  person: string,
  { news: { parts }, openId }: { news: WhatIsNew; openId: string | null },
  { authors }: Pick<PostDoc, "authors">,
): NewPart | null {
  const by = parts.filter(({ key, text, approved }) => {
    const field = key.startsWith("file:") ? `alt:${key.slice(5)}` : key;
    const marks = marksOf(text, {
      approved,
      isMarked: true,
      authors: authors[field as Field] ?? [],
      over: null,
      hasLink: false,
    });
    return newWordsBy(marks).some(([id]) => id === person);
  });
  return by.find(({ channelId }) => channelId === openId) ?? by.at(0) ?? null;
}
