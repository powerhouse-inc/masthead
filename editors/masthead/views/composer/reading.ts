/**
 * What of the new things in a post a reviewer has had on the screen. Approving
 * says yes to all of it, so all of it has to be shown before, line by line.
 */
import { countWords } from "../../lib/count-words.js";
import { ink } from "../../lib/ink.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { capital } from "../../lib/time.js";
import {
  partName,
  type Amount,
  type NewPart,
  type WhatIsNew,
} from "../../lib/what-is-new.js";
import type { Field } from "../../lib/words.js";
import { marksOf, newWordsBy } from "./marks.js";

/** Something that is on the screen or not: a line, an image, a place. */
export interface Unit extends Amount {
  /** The same as long as it says the same. */
  key: string;
  /** Which line of the text it is, or null for what has no lines. */
  line: number | null;
  /** Which of the words that were taken out: they stand below the text. */
  run: number | null;
}

interface NewLine {
  newWords: number;
  /** The approved words that stood there. */
  gone: string;
}

/** The new words of each line that has some, or that lacks some. */
function newByLine(text: string, approved: string | null) {
  const lines = new Map<number, NewLine>();
  const at = (line: number) => {
    const known = lines.get(line) ?? { newWords: 0, gone: "" };
    lines.set(line, known);
    return known;
  };
  let line = 0;
  for (const part of ink(text, approved)) {
    const rows = part.text.split("\n");
    if (part.gone.trim() !== "") {
      // Beside the first word that stands where they stood.
      const first = rows.findIndex((row) => row.trim() !== "");
      at(line + Math.max(0, first)).gone += `${part.gone}\n`;
    }
    for (const [index, row] of rows.entries()) {
      if (!part.fresh || row.trim() === "") continue;
      at(line + index).newWords += countWords(row);
    }
    line += rows.length - 1;
  }
  return lines;
}

/** The numbers of the lines on which something new can be seen. */
export const newLines = (text: string, approved: string | null): number[] => [
  ...newByLine(text, approved).keys(),
];

/** Each text with how often it stood there before, as the same can come twice. */
function counted(texts: readonly string[]): number[] {
  const times = new Map<string, number>();
  return texts.map((text) => {
    const count = times.get(text) ?? 0;
    times.set(text, count + 1);
    return count;
  });
}

const known = new WeakMap<NewPart, Unit[]>();

/**
 * All that has to be seen of a part. The key of each says all that is new about
 * it, so what was read counts as read only as long as it is still that.
 */
export function unitsOf(part: NewPart): Unit[] {
  const before = known.get(part);
  if (before) return before;
  const { key, what, text, approved, gone, fileId } = part;
  const units: Unit[] = [];
  const none = { line: null, run: null, newWords: 0, goneWords: 0 };
  const isFile = key.startsWith("file:");
  // A teaser made from the title isn't shown in lines.
  if (key.startsWith("made:")) {
    const { newWords } = part;
    units.push({ ...none, key: `${key}\n${text}`, newWords });
  } else {
    if (what !== null || (isFile && approved === null)) {
      units.push({ ...none, key: `${key}\n${fileId}\n${what}` });
    }
    const rows = text.split("\n");
    const nth = counted(rows);
    for (const [line, { newWords, gone: words }] of newByLine(text, approved)) {
      const same = [key, nth[line], rows[line], words].join("\n");
      units.push({ ...none, key: same, line, newWords });
    }
  }
  const nth = counted(gone);
  for (const [run, words] of gone.entries()) {
    const same = [key, "gone", nth[run], words].join("\n");
    units.push({ ...none, key: same, run, goneWords: countWords(words) });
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

/** The part, and how much of it hasn't been on the screen. */
export interface ToRead extends Amount {
  part: NewPart;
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
    goneWords: left.reduce((sum, one) => sum + one.goneWords, 0),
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
      const { line, run } = unit;
      const isNext =
        run !== null
          ? run > 0
          : line !== null &&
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

const quoted = (words: string) => `“${words.replace(/\s+/g, " ").trim()}”`;

/** What somebody who can't see it hears of these units, word for word. */
export function heardOf(part: NewPart, units: readonly Unit[]): string {
  const { text, approved, what, gone } = part;
  const lines = new Set(units.flatMap(({ line }) => line ?? []));
  const isWhole = units.some(({ line, run }) => line === null && run === null);
  const fresh: string[] = [];
  let line = 0;
  for (const { text: words, fresh: isFresh } of ink(text, approved)) {
    for (const [index, row] of words.split("\n").entries()) {
      if (index > 0) line++;
      const isAsked = lines.has(line) || part.key.startsWith("made:");
      if (isFresh && isAsked && row.trim() !== "") fresh.push(quoted(row));
    }
  }
  const out = units.flatMap(({ run }) =>
    run === null ? [] : quoted(gone[run]),
  );
  const about = isWhole && what !== null ? `, ${what}` : "";
  return [
    `${capital(partName(part))}${about}.`,
    ...(fresh.length > 0
      ? [`${approved === null ? "" : "New: "}${fresh.join(" ")}`]
      : []),
    ...(out.length > 0 ? [`Taken out: ${out.join(" ")}`] : []),
  ].join(" ");
}
