/**
 * Compares DEV's page of a draft with the approved page, before anybody else
 * sees it. All of the approved text must be there, in its order. DEV may add
 * signs of Markdown that it shows as written, and little else: more may be an
 * error text.
 */
import { lostInTitle } from "../../../integrations/dev/title.js";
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

/** What a person calls the part of a page that these tags are around. */
function partOf(open: string[]): string {
  if (open.includes("table")) return "a table";
  if (open.includes("pre")) return "a code block";
  if (open.includes("li")) return "a list";
  if (open.includes("blockquote")) return "a quote";
  return open.some((tag) => /^h\d$/.test(tag)) ? "a heading" : "a paragraph";
}

/** The part of the approved page in which its text's character `index` is. */
function partAt(approved: string, index: number): string {
  const open: string[] = [];
  let part = "a paragraph";
  let length = 0;
  // Text and tags take turns.
  for (const piece of approved.split(new RegExp(`(${TAG.source})`))) {
    const [, closing, name] = /^<(\/?)([a-z][a-z\d]*)/.exec(piece) ?? [];
    if (name) {
      if (closing) open.splice(open.lastIndexOf(name));
      else if (!/^(?:br|hr|img)$/.test(name)) open.push(name);
      continue;
    }
    const text = plain(piece);
    if (!text) continue;
    part = partOf(open);
    length += text.length;
    if (length > index) break;
  }
  return part;
}

/**
 * What DEV may show as written where the approved page formats. Digits, as of
 * a list's numbers, count among the few others.
 */
const MARKDOWN_SIGN = /[*_~`()[\]#>+\-=|.!:\\]/;
/** So many other characters in a row may be added. */
const FEW = 3;
/** How many ways of reading are followed at once. */
const WAYS = 200;
/**
 * How many of them are followed in all, which takes about a second. Only a very
 * long or repetitive text that differs comes near.
 */
const WORK = 10_000_000;

const UNPUBLISHED =
  "Nothing was published, and a draft was left in your DEV dashboard.";
const NEXT =
  "Change it in Masthead and try again; the draft on DEV is updated by itself.";

/**
 * Whether `shown` is `wanted` with only allowed additions, and if not, how far
 * it can be read. A character may stand for itself or be an addition, so all
 * ways of reading are followed: each is how much of `wanted` it has read, with
 * the number of other characters added since.
 */
function read(wanted: string, shown: string) {
  let ways = new Map([[0, 0]]);
  let far = 0;
  let work = 0;
  for (const sign of shown) {
    work += ways.size;
    if (work > WORK) {
      throw new PostRefused(
        `This article is too long or too repetitive for Masthead to compare with DEV's page. ${UNPUBLISHED} ${NEXT}`,
      );
    }
    const next = new Map<number, number>();
    const follow = (at: number, added: number) => {
      if (added < (next.get(at) ?? Infinity)) next.set(at, added);
    };
    for (const [at, added] of ways) {
      if (wanted.startsWith(sign, at)) follow(at + sign.length, 0);
      if (MARKDOWN_SIGN.test(sign)) follow(at, added);
      else if (added < FEW) follow(at, added + 1);
    }
    if (next.size === 0) return { isAll: false, far };
    ways =
      next.size > WAYS
        ? new Map([...next].sort(([a], [b]) => b - a).slice(0, WAYS))
        : next;
    far = Math.max(far, ...ways.keys());
  }
  return { isAll: ways.has(wanted.length), far };
}

/** Whether all of `wanted` is in `shown`, in its order. */
function isWithin(wanted: string, shown: string): boolean {
  let at = 0;
  for (const sign of shown) {
    if (wanted.startsWith(sign, at)) at += sign.length;
  }
  return at === wanted.length;
}

const errorsIn = (text: string) =>
  text.match(/Liquid(?:syntax)?error/gi)?.length ?? 0;

/**
 * Throws unless DEV's page of the draft has all of the approved page's text and
 * adds nothing that matters. The message never quotes the text.
 */
export function checkDraft(markdown: string, draftHtml: string): void {
  const approved = renderMarkdown(markdown).html;
  const wanted = plain(approved);
  const shown = plain(withoutButtons(draftHtml));
  const hasError = errorsIn(shown) > errorsIn(wanted);
  if (shown === wanted) return;
  const { isAll, far } = read(wanted, shown);
  if (isAll && !hasError) return;

  const what = hasError
    ? "show an error in place of the text"
    : isWithin(wanted, shown)
      ? `show something in ${partAt(approved, far)} that the post doesn't have`
      : `lose or move text in ${partAt(approved, far)}`;
  throw new PostRefused(`DEV would ${what}. ${UNPUBLISHED} ${NEXT}`);
}

const oneLine = (title: string) => title.replace(/\s+/g, " ").trim();

/** Invisible signs are named by their number. */
const named = (sign: string) =>
  /[\p{C}\p{Z}]/u.test(sign)
    ? `U+${sign.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`
    : sign;

/** Throws unless DEV saved the title as approved, but for its spaces. */
export function checkTitle(title: string, saved: string): void {
  if (oneLine(saved) === oneLine(title)) return;
  const lost = lostInTitle(title).map(named);
  const what =
    lost.length > 0
      ? `DEV removes these signs from a title: ${lost.join(" ")}`
      : "DEV saves this title differently";
  throw new PostRefused(`${what}. ${UNPUBLISHED} ${NEXT}`);
}
