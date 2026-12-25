/**
 * What X takes, for the module and the piece.
 *
 * Read on 2026-12-25:
 * - https://docs.x.com/fundamentals/counting-characters: 280 characters, by X's
 *   own count
 * - https://help.x.com/en/using-x/x-premium: 25,000 with X Premium. Known only
 *   from a search result, as the page itself couldn't be opened
 * - https://docs.x.com/x-api/media/introduction: up to 20 images, or one GIF, or
 *   one video. 5 MB for an image. A video has 0.5 seconds to 20 minutes and up
 *   to 512 MB
 * - https://docs.x.com/x-api/media/create-media-metadata: 1,000 characters of alt
 *   text
 * - https://docs.x.com/x-api/media/quickstart/best-practices: the types, and a
 *   width of a third to three times the height for a video
 */
export const MAX_LENGTH = 280;
export const LONG_LENGTH = 25_000;
export const MAX_IMAGES = 20;
export const ALT_LENGTH = 1000;

const MEGABYTE = 1024 * 1024;

export const IMAGE = {
  types: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  maxBytes: 5 * MEGABYTE,
  maxAlt: ALT_LENGTH,
};
export const VIDEO = {
  types: ["video/mp4"],
  maxBytes: 512 * MEGABYTE,
  maxAlt: ALT_LENGTH,
  minSeconds: 0.5,
  maxSeconds: 1200,
  aspectRatio: { min: 1 / 3, max: 3 },
};
