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

/** The text so that Discord shows it as it is. Links stay as they are. */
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
  for (const [start, end] of addressesIn(text)) {
    for (let at = start; at < end; at++) marks.delete(at);
  }
  let result = "";
  let from = 0;
  for (const at of [...marks].sort((one, other) => one - other)) {
    result += `${text.slice(from, at)}\\`;
    from = at;
  }
  return result + text.slice(from);
}
