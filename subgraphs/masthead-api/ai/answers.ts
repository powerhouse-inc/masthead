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

/** Text in square brackets that isn't a link, an image, a footnote or a task. */
const GAP = /(?<![!\]\\])\[(?!\^)([^[\]\n\\]{2,120})\](?![([:])/g;

/** What the texts leave open, as in `[number of visitors]`. */
export function gapsIn(...texts: string[]): string[] {
  const found = texts.flatMap((text) =>
    [...text.matchAll(GAP)].map(([, gap]) => gap.trim()),
  );
  return [...new Set(found)].filter((gap) => gap !== "");
}
