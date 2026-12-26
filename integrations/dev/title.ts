/**
 * What DEV takes out of a title, so that the app can say it before a review.
 * This is Forem's `TITLE_CHARACTERS_ALLOWED`, read on 2026-12-25:
 * https://github.com/forem/forem/blob/main/app/models/article.rb
 * Ruby's `[:word:]`, `[:space:]` and `[:punct:]` are written out as Ruby reads
 * them, which was compared over every code point.
 */
const REMOVED =
  /[^\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\p{Join_Control}\p{White_Space}\p{P}$+<=>^`|~\p{Sc}\u00a9\u00ae\u061c\u180e\u200c-\u200f\u202c-\u202e\u2066-\u2069\u2122\u2139\u2194-\u2199\u21a9\u21aa\u231a\u231b\u2328\u23cf\u23e9-\u23f3\u23f8-\u23fa\u24c2\u25aa\u25ab\u25b6\u25c0\u25fb-\u25fe\u2600-\u273f\u2744\u2747\u274c\u274e\u2753-\u2755\u2757\u2763\u2764\u2795-\u2797\u27a1\u27b0\u27bf\u2934\u2935\u2b00-\u2bff\u3030\u303d\u3297\u3299\u{1f000}-\u{1ffff}]/gu;

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** A sign that a person sees as one emoji with what hangs on it. */
const EMOJI = /^[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;

/**
 * The signs of this title that stop the article, each once: what DEV would take
 * out, an emoji as a whole. A byte order mark is left out, as the piece takes
 * it for a space, and so for no change.
 */
export function lostInTitle(title: string): string[] {
  const found = new Set<string>();
  if (title.search(REMOVED) < 0) return [];
  for (const { segment } of GRAPHEMES.segment(title)) {
    const signs = segment.match(REMOVED)?.filter((sign) => sign !== "\ufeff");
    if (!signs?.length) continue;
    for (const sign of EMOJI.test(segment) ? [segment] : signs) found.add(sign);
  }
  return [...found];
}

/**
 * A title as DEV saves it: a space for each such sign, and spaces tidied. Ruby's
 * `\s` and `strip` know only these six, so a no-break space stays.
 */
export const savedTitle = (title: string) =>
  title
    .replace(REMOVED, " ")
    .replace(/[ \t\n\v\f\r]+/g, " ")
    .replace(/^ | $/g, "");

/** A sign as a person can read it: an invisible one by its number. */
export const named = (sign: string) =>
  /^[\p{C}\p{Z}]/u.test(sign)
    ? `U+${sign.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`
    : sign;
