/** What can be read out of a model's answer: its JSON, quotes and gaps. */
import type { z } from "zod";

/** How many places in an answer are tried as the start of its JSON. */
const MOST_STARTS = 10;

const ESCAPES: Record<string, string> = {
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
};

/**
 * The object that starts at `start`, with what models often get wrong put
 * right: line breaks inside a text, and a comma after the last entry. Null if
 * it doesn't end.
 */
function objectAt(answer: string, start: number): string | null {
  const parts: string[] = [];
  let depth = 0;
  let inText = false;
  for (let at = start; at < answer.length; at++) {
    const character = answer[at];
    if (inText) {
      if (character === "\\") parts.push(character, answer[++at] ?? "");
      else parts.push(ESCAPES[character] ?? character);
      inText = character !== '"';
      continue;
    }
    if (/\s/.test(character)) continue;
    if (character === "}" || character === "]") {
      if (parts.at(-1) === ",") parts.pop();
      depth--;
    } else if (character === "{" || character === "[") depth++;
    else if (character === '"') inText = true;
    parts.push(character);
    if (depth === 0) return parts.join("");
  }
  return null;
}

function parse<T>(json: string, schema: z.ZodType<T>): T | null {
  try {
    const found = schema.safeParse(JSON.parse(json));
    return found.success ? found.data : null;
  } catch {
    return null;
  }
}

/** Reads an answer as it should be, or else leniently. Null if neither works. */
export function readAnswer<T>(answer: string, schema: z.ZodType<T>): T | null {
  const exact = parse(answer, schema);
  if (exact !== null) return exact;
  let start = answer.indexOf("{");
  for (let tries = 0; start !== -1 && tries < MOST_STARTS; tries++) {
    const object = objectAt(answer, start);
    const found = object === null ? null : parse(object, schema);
    if (found !== null) return found;
    start = answer.indexOf("{", start + 1);
  }
  return null;
}

const PLAIN: Record<string, string> = {
  "“": '"',
  "”": '"',
  "„": '"',
  "«": '"',
  "»": '"',
  "‘": "'",
  "’": "'",
  "‚": "'",
  "–": "-",
  "—": "-",
  "*": "",
  _: "",
  "`": "",
};

/** A text without what a quote may leave out, and where each part was. */
function plainOf(text: string) {
  let plain = "";
  const places: number[] = [];
  for (let at = 0; at < text.length; at++) {
    const isSpace = /\s/.test(text[at]);
    if (isSpace && (plain === "" || plain.endsWith(" "))) continue;
    const character = isSpace ? " " : (PLAIN[text[at]] ?? text[at]);
    if (character === "") continue;
    plain += character;
    places.push(at);
  }
  return { plain, places };
}

/**
 * The words that a model quotes, as the text has them, or null if they aren't
 * in it. Other quotation marks, spaces and emphasis don't count.
 */
export function quoteIn(text: string, quote: string): string | null {
  const cut = quote.trim().replace(/^(?:…|\.{3})\s*|\s*(?:…|\.{3})$/g, "");
  if (cut !== "" && /[\p{L}\p{N}]/u.test(cut) && text.includes(cut)) return cut;
  const wanted = plainOf(cut).plain.trim();
  if (!/[\p{L}\p{N}]/u.test(wanted)) return null;
  const { plain, places } = plainOf(text);
  const found = plain.indexOf(wanted);
  if (found === -1) return null;
  return text.slice(places[found], places[found + wanted.length - 1] + 1);
}

/** Square brackets with something in them, whether escaped or not. */
const BRACKETS = /\\?\[(?!\^)([^[\]\n\\]{1,300})\\?\]/g;

/** Of a link: what stands in round brackets after it, up to a title. */
const ADDRESS_IN =
  /^\(\s*(?:\{link\}|<?(?:[a-z][a-z0-9+.-]*:[^\s)]|[/#?]|\.{1,2}\/|[^\s()]+\.[\p{L}]{2,}(?:[/?#:][^\s)]*)?[)\s>]))/iu;

/**
 * A line that says where a link with this name leads: `[name]: address`, with
 * a title at most. With more words after it, it is a sentence.
 */
const DEFINITION =
  /^ {0,3}\[([^\]\n]{1,300})\]:[ \t]*<?(?:[a-z][a-z0-9+.-]*:|[/#?]|\.{1,2}\/|[^\s<>]{1,253}\.\p{L}{2,63}(?=[\s/?#>:]|$))[^\s<>]*>?(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?[ \t]*$/gimu;

const nameOf = (label: string) => label.trim().toLowerCase();

/** Whether brackets with this at `start` are the box of a task in a list. */
const isTask = (text: string, start: number, label: string) =>
  /^[ xX]$/.test(label) &&
  /\n[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+$/.test(
    // The start of the text is the start of a line, too.
    (start < 20 ? "\n" : "") + text.slice(Math.max(0, start - 20), start),
  );

/**
 * What the texts leave open, as in `[number of visitors]`. Brackets that only
 * look like a link are gaps, too: it is better to list one too many.
 */
export function gapsIn(...texts: string[]): string[] {
  const found = texts.flatMap((text) => {
    const links = new Set(
      [...text.matchAll(DEFINITION)].map(([, name]) => nameOf(name)),
    );
    return [...text.matchAll(BRACKETS)].flatMap(({ index, 0: all, 1: gap }) => {
      const after = text.slice(index + all.length, index + all.length + 400);
      const reference = /^\[([^\]\n]{0,300})\]/.exec(after)?.[1];
      const isLink =
        links.has(nameOf(gap)) ||
        (reference !== undefined && links.has(nameOf(reference))) ||
        ADDRESS_IN.test(after);
      return isLink || isTask(text, index, gap) ? [] : [gap.trim()];
    });
  });
  return [...new Set(found)].filter((gap) => gap !== "");
}
