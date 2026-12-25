/**
 * What Medium's old interface takes, for the module and the piece. Read on
 * 2026-12-25: https://github.com/Medium/medium-api-docs, archived since
 * 2023-03-02. It takes JPEG, PNG, GIF and TIFF images, reads the first three
 * tags and ignores tags over 25 characters and titles over 100. Medium
 * publishes no size for an image or a post, so this is what Masthead takes.
 */
/** How many are sent; Medium reads fewer. */
export const MAX_TAGS = 5;
export const USED_TAGS = 3;
export const TAG_LENGTH = 25;
export const TITLE_LENGTH = 100;

export const IMAGE = {
  types: ["image/jpeg", "image/png", "image/gif"],
  maxBytes: 8 * 1024 * 1024,
};
