/**
 * What Bluesky takes, for the module and the piece.
 *
 * Read on 2026-12-25:
 * - https://github.com/bluesky-social/atproto/blob/main/packages/bsky/lexicons/app/bsky/feed/post.json:
 *   300 graphemes and 3,000 bytes, up to 8 extra tags of 64 graphemes
 * - …/app/bsky/embed/images.json: up to 4 images of 2,000,000 bytes, with alt text
 * - …/app/bsky/embed/external.json: a card's thumbnail up to 1,000,000 bytes
 * - …/app/bsky/embed/video.json: MP4 up to 300,000,000 bytes
 * - https://bsky.network/docs/advanced-guides/rate-limits: a Bluesky server
 *   takes blobs up to 52,428,800 bytes, and the video service stores its own,
 *   smaller copy there
 * - https://bsky.app/profile/bsky.app/post/3lk26lynkws2u: videos up to 3 minutes
 *
 * The two pages on videos don't agree, and the account's daily limits aren't
 * published, so Masthead takes 100 MB and 3 minutes, which is cautious.
 */
export const MAX_LENGTH = 300;

/**
 * Every letter of a link counts, and the main post's address isn't known while
 * writing. This keeps room for a long one; Bluesky refuses what is too long.
 */
export const LINK_LENGTH = 80;

export const MAX_IMAGES = 4;
export const IMAGE = {
  types: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  maxBytes: 2_000_000,
};
export const THUMBNAIL_BYTES = 1_000_000;
export const VIDEO = { types: ["video/mp4"], maxBytes: 100_000_000 };
export const VIDEO_SECONDS = 180;
export const MAX_TAGS = 8;
export const TAG_LENGTH = 64;
