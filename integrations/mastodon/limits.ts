/**
 * What Mastodon takes, for the module and the piece. A server can allow more;
 * the piece checks when connecting that it doesn't allow less.
 *
 * Read on 2026-12-25:
 * - https://docs.joinmastodon.org/user/posting/: 500 characters, 23 for a link,
 *   only the name of a mention, images up to 16 MB, videos up to 99 MB
 * - https://docs.joinmastodon.org/methods/instance/#v2: the same in bytes, as
 *   `image_size_limit` and `video_size_limit`, and the types
 */
export const MAX_LENGTH = 500;
export const LINK_LENGTH = 23;

/** Mastodon takes more types; these are the ones Masthead has. */
export const IMAGE = {
  types: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  maxBytes: 16_777_216,
};
export const VIDEO = { types: ["video/mp4"], maxBytes: 103_809_024 };
