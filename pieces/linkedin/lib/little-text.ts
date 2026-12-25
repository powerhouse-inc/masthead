/** A `#` and one word, unless it is part of an address or of a longer word. */
const HASHTAG =
  /(?<![\p{L}\p{N}/&#_])#(?=[\p{L}\p{N}_]*\p{L})([\p{L}\p{N}_]+)|[\\|{}@[\]()<>#*_~]/gu;

const RESERVED = /[\\|{}@[\]()<>#*_~]/g;

/**
 * The text in LinkedIn's "little" format: every reserved character is escaped,
 * so that people read it as it was typed, and nobody is mentioned. Hashtags are
 * marked as such and can be clicked.
 * https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format
 */
export const littleText = (text: string): string =>
  text.replace(HASHTAG, (match, word?: string) =>
    word === undefined
      ? `\\${match}`
      : `{hashtag|\\#|${word.replace(RESERVED, "\\$&")}}`,
  );
