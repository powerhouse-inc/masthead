/**
 * What DEV takes, for the module and the piece. Read on 2026-12-25:
 * - https://developers.forem.com/api/v1: up to 4 tags, a title, Markdown, the
 *   cover as an address
 * - https://github.com/forem/forem/blob/main/app/models/article.rb: the text up
 *   to 800 KB, the title up to 128 characters
 * DEV publishes no size for a cover, so this is what Masthead takes.
 */
export const MAX_TAGS = 4;
export const TAG_LENGTH = 30;
export const TITLE_LENGTH = 128;

export const IMAGE = {
  types: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  maxBytes: 8 * 1024 * 1024,
};
