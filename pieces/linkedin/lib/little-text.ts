import { addressesIn } from "../../../lib/text.js";

const WORD = String.raw`[\p{L}\p{M}\p{N}_]`;

/** A `#` and one word with a letter in it, unless a longer word ends there. */
const HASHTAG = new RegExp(
  String.raw`(?<!${WORD}|[/&#])#(?=${WORD}*\p{L})(${WORD}+)|[\\|{}@[\]()<>#*_~]`,
  "gu",
);

const escape = (text: string) => text.replace(/[\\|{}@[\]()<>#*_~]/g, "\\$&");

/** Text without an address in it. */
const withHashtags = (text: string) =>
  text.replace(HASHTAG, (match, word?: string) =>
    word === undefined ? `\\${match}` : `{hashtag|\\#|${escape(word)}}`,
  );

/**
 * The text in LinkedIn's "little" format: every reserved character is escaped,
 * so that people read it as it was typed, and nobody is mentioned. Hashtags are
 * marked as such and can be clicked, except inside an address.
 * https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format
 */
export function littleText(text: string): string {
  let written = "";
  let from = 0;
  for (const [start, end] of addressesIn(text)) {
    written += withHashtags(text.slice(from, start));
    written += escape(text.slice(start, end));
    from = end;
  }
  return written + withHashtags(text.slice(from));
}
