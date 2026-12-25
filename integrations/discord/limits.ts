/**
 * What Discord takes, for the module and the piece.
 *
 * Read on 2026-12-25:
 * - https://docs.discord.com/developers/resources/webhook#execute-webhook:
 *   2,000 characters
 * - https://docs.discord.com/developers/resources/message#attachment-object:
 *   alt text of up to 1,024 characters
 * - https://docs.discord.com/developers/reference#uploading-files: 20 MiB a
 *   file; a boosted server takes more
 */
export const MAX_LENGTH = 2000;
export const ALT_LENGTH = 1024;

/** The main post's address isn't known while writing; room for a long one. */
export const LINK_LENGTH = 80;

const MAX_BYTES = 20 * 1024 * 1024;

export const IMAGE = {
  types: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  maxBytes: MAX_BYTES,
};
export const VIDEO = {
  types: ["video/mp4", "video/quicktime"],
  maxBytes: MAX_BYTES,
};
