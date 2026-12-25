/**
 * What Ghost takes, for the module and the piece. Read on 2026-12-25:
 * - https://github.com/TryGhost/Ghost/blob/main/ghost/core/core/server/data/schema/schema.ts:
 *   title 255, summary 300 and alt text 191 characters
 * - https://docs.ghost.org/admin-api/images/uploading-an-image: the types
 * Ghost publishes no size for an image, so this is what Masthead takes.
 */
export const MAX_TITLE = 255;
export const MAX_EXCERPT = 300;
export const MAX_ALT = 191;

export const IMAGE = {
  types: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  maxBytes: 8 * 1024 * 1024,
};
