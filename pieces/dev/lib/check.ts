/**
 * Compares DEV's page of a draft with the approved page. DEV runs more of a
 * text than the approved page does, and what it would drop or add shows here,
 * before anybody else sees it.
 */
import { renderMarkdown } from "../../../lib/markdown.js";
import { PostRefused } from "../../shared/errors.js";

/** A tag, also with a `>` in one of its values. */
const TAG = /<(?:[^<>"']|"[^"]*"|'[^']*')*>/g;

const NAMED: Partial<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function character(entity: string, name: string): string {
  if (!name.startsWith("#")) return NAMED[name] ?? entity;
  const isHex = name[1] === "x" || name[1] === "X";
  const code = Number.parseInt(name.slice(isHex ? 2 : 1), isHex ? 16 : 10);
  return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
}

/** The text of a piece of HTML, without white space. */
const plain = (html: string) =>
  html
    .replace(TAG, "")
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, character)
    .replace(/[\s\u200b]/g, "");

/** The buttons on DEV's code blocks are drawings with titles. */
const withoutButtons = (html: string) =>
  html.replace(/<svg\b[\s\S]*?<\/svg>/gi, "");

const ERROR = /Liquid(?:syntax)?error/i;

/** What a person calls the part of a page that these tags are around. */
function partOf(open: string[]): string {
  if (open.includes("table")) return "a table";
  if (open.includes("pre")) return "a code block";
  if (open.includes("li")) return "a list";
  if (open.includes("blockquote")) return "a quote";
  return open.some((tag) => /^h\d$/.test(tag)) ? "a heading" : "a paragraph";
}

/** The first part of the approved page whose text isn't in DEV's, if any. */
function missing(approved: string, shown: string): string | undefined {
  const open: string[] = [];
  let from = 0;
  // Text and tags take turns.
  for (const piece of approved.split(new RegExp(`(${TAG.source})`))) {
    const [, closing, name] = /^<(\/?)([a-z][a-z\d]*)/.exec(piece) ?? [];
    if (name) {
      if (closing) open.splice(open.lastIndexOf(name));
      else if (!/^(?:br|hr|img)$/.test(name)) open.push(name);
      continue;
    }
    const text = plain(piece);
    const at = shown.indexOf(text, from);
    if (at < 0) return partOf(open);
    from = at + text.length;
  }
  return undefined;
}

/**
 * Throws unless DEV's page of the draft has the text of the approved page,
 * nothing less and nothing more. The message never quotes the text.
 */
export function checkDraft(markdown: string, draftHtml: string): void {
  const approved = renderMarkdown(markdown).html;
  const wanted = plain(approved);
  const shown = plain(withoutButtons(draftHtml));
  const hasError = ERROR.test(shown) && !ERROR.test(wanted);
  if (shown === wanted && !hasError) return;

  const part = hasError ? undefined : missing(approved, shown);
  const what = hasError
    ? "show an error in place of the text"
    : part
      ? `drop or change part of ${part}`
      : "show something that the post doesn't have";
  throw new PostRefused(
    `DEV would ${what}. Nothing was published, and a draft was left in your DEV dashboard. Simplify the text and try again.`,
  );
}
