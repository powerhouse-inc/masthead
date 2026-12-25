/**
 * Discord shows a message's content as Markdown. A backslash before a sign
 * makes it show the sign. Discord doesn't document this: its help page lists
 * what it formats (read on 2026-12-25,
 * https://support.discord.com/hc/en-us/articles/210298617), and the backslash
 * is what Markdown and Discord's libraries use.
 */
import { addressesIn } from "../../lib/text.js";

/** Signs that format wherever they stand, and `<…>`, such as a mention. */
const ANYWHERE = /[\\*_~`|[]|<(?=[@#:/]|a:|t:|id:)/g;
/** Signs that format at the start of a line: headers, quotes and lists. */
const AT_START = /^([ \t]*)(?=(?:#{1,3}|-#|>>>|>|[-+])[ \t])/gm;
const NUMBERED = /^([ \t]*\d+)(?=\.[ \t])/gm;

/** An address in angle brackets, which Discord would take as its own. */
const BRACKETED = /<(https?:\/\/[^\s<>]+|\{link\})>/g;

const PAIRS: Partial<Record<string, string>> = { ")": "(", "]": "[" };

/**
 * Where an address ends and something hangs on it: a bracket it didn't open,
 * code or a spoiler, punctuation before a sign, or the signs that close what
 * was opened before it. Its length if there is nothing.
 */
function endOf(address: string, before: string): number {
  const open: Partial<Record<string, number>> = {};
  for (let at = 0; at < address.length; at++) {
    const sign = address[at];
    const opener = PAIRS[sign];
    if (sign === "(" || sign === "[") open[sign] = (open[sign] ?? 0) + 1;
    else if (opener !== undefined) {
      const left = open[opener] ?? 0;
      if (left === 0) return at;
      open[opener] = left - 1;
    }
    if (/^(?:`|\|\||[.,;:!?][*_~|`])/.test(address.slice(at))) return at;
  }
  // Each starts only where its run does, or a long one is read over and over.
  const closing = /(?:(?<!\*)\*+|(?<!_)_+|~~)$/.exec(address);
  return closing && before.includes(closing[0])
    ? closing.index
    : address.length;
}

/**
 * The text so that Discord shows it as it is. Links stay as they are, except
 * where something hangs on one: then angle brackets, which Discord doesn't
 * show, keep them apart, at the price of that link's preview.
 */
export function escaped(text: string): string {
  // Lines first, on the whole text: a link may stand before the end of one.
  const marks = new Set<number>();
  for (const match of text.matchAll(AT_START)) {
    marks.add(match.index + match[1].length);
  }
  for (const match of text.matchAll(NUMBERED)) {
    marks.add(match.index + match[1].length);
  }
  for (const { index } of text.matchAll(ANYWHERE)) marks.add(index);
  const keep = (from: number, to: number) => {
    for (let at = from; at < to; at++) marks.delete(at);
  };

  const inserts: [at: number, what: string][] = [];
  const bracketed = [...text.matchAll(BRACKETED)].map(
    ({ index, 0: all }) => [index, index + all.length] as const,
  );
  for (const [from, to] of bracketed) {
    // `\<` and `\>` are shown; the pair inside is Discord's.
    keep(from, to);
    inserts.push([from, "\\<"], [to - 1, ">\\"]);
  }
  for (const [start, end] of addressesIn(text)) {
    if (bracketed.some(([from, to]) => start > from && end < to)) continue;
    const stop = start + endOf(text.slice(start, end), text.slice(0, start));
    keep(start, stop);
    if (stop < end) inserts.push([start, "<"], [stop, ">"]);
  }
  for (const at of marks) inserts.push([at, "\\"]);

  let result = "";
  let from = 0;
  // Stable: a closing bracket stays before the backslash at the same place.
  for (const [at, what] of inserts.sort(([one], [other]) => one - other)) {
    result += text.slice(from, at) + what;
    from = at;
  }
  return result + text.slice(from);
}
