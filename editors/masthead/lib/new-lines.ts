/**
 * What is new in a text, line by line, and a name for each of them: whoever has
 * read a line has read exactly that one. The Composer, the Desk and the Board
 * all go by these names, so a word that was read in one line never counts for
 * the same word in another.
 */
import { countWords } from "./count-words.js";
import type { Ink } from "./ink.js";

export interface NewLine {
  /** Its number in the text. */
  line: number;
  newWords: number;
  /** The approved words that stood there. */
  gone: string;
  /** Nothing but the breaks between the lines has changed. */
  isBreak: boolean;
  /**
   * The same as long as the line says the same, lacks the same words, and
   * stands at the same place among the approved ones.
   */
  key: string;
}

/**
 * Each with its number among those that are the same, and how many there are:
 * with one more of them, nobody knows any more which of them was read.
 */
function told(names: readonly string[]): string[] {
  const all = new Map<string, number>();
  for (const name of names) all.set(name, (all.get(name) ?? 0) + 1);
  const times = new Map<string, number>();
  return names.map((name) => {
    const nth = (times.get(name) ?? 0) + 1;
    times.set(name, nth);
    return `${name}\n${nth}/${all.get(name)}`;
  });
}

/** `name` tells the texts of a post apart, `parts` are what `ink` says of it. */
export function newLinesOf(
  name: string,
  parts: readonly Ink[],
): ReadonlyMap<number, NewLine> {
  const rows = parts
    .map(({ text }) => text)
    .join("")
    .split("\n");
  const lines = new Map<number, NewLine & { from: number }>();
  let line = 0;
  /**
   * How many of the approved words stand before it. Not how many lines: which of
   * two empty ones is new, nobody can tell.
   */
  let from = 0;
  const at = (number: number) => {
    const none = { newWords: 0, gone: "", isBreak: true, key: "" };
    const known = lines.get(number) ?? { line: number, from, ...none };
    lines.set(number, known);
    return known;
  };
  for (const { text, fresh, gone } of parts) {
    const own = text.split("\n");
    // Beside the first word that stands where they stood.
    const first = own.findIndex((row) => row.trim() !== "");
    if (gone.trim() !== "") {
      const beside = at(line + Math.max(0, first));
      beside.gone += `${gone}\n`;
      beside.isBreak = false;
    } else if (gone !== "") at(line);
    from += countWords(gone);
    if (fresh && first < 0) at(line);
    for (const [index, row] of own.entries()) {
      if (!fresh || row.trim() === "") continue;
      const one = at(line + index);
      one.newWords += countWords(row);
      one.isBreak = false;
    }
    if (!fresh) from += countWords(text);
    line += own.length - 1;
  }
  const all = [...lines.values()];
  const names = told(
    all.map((one) => [name, one.from, rows[one.line], one.gone].join("\n")),
  );
  return new Map(
    all.map(({ from: _, ...one }, index) => [
      one.line,
      { ...one, key: names[index] },
    ]),
  );
}
