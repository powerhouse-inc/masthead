/**
 * What Telegram's Bot API takes, for the module and the piece.
 *
 * Read on 2026-12-25, https://core.telegram.org/bots/api:
 * - #sendmessage: 4,096 characters
 * - #sendphoto: a caption of 1,024, a photo of 10 MB, width and height
 *   together at most 10,000 and at most 20 to 1
 * - #sendvideo: MP4, 50 MB, a caption of 1,024
 * The page doesn't say which image types are photos; JPEG and PNG are the
 * cautious choice.
 */
export const MAX_LENGTH = 4096;
export const CAPTION_LENGTH = 1024;

/** The main post's address isn't known while writing; room for a long one. */
export const LINK_LENGTH = 80;

export const IMAGE = {
  types: ["image/jpeg", "image/png"],
  maxBytes: 10_000_000,
};
export const IMAGE_RATIO = { min: 1 / 20, max: 20 };
export const VIDEO = { types: ["video/mp4"], maxBytes: 50_000_000 };

/** Telegram counts characters: an emoji of several counts as several. */
export const lengthOf = (text: string) => Array.from(text).length;
