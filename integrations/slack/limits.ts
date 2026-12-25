/**
 * What Slack takes, for the module and the piece.
 *
 * Read on 2026-12-25:
 * - https://docs.slack.dev/reference/methods/chat.postMessage#truncating: keep a
 *   text to 4,000 characters; a longer one may be split into several messages
 * - https://docs.slack.dev/reference/methods/files.getUploadURLExternal: alt
 *   text of up to 1,000 characters
 * Those pages publish no size for a file, and a workspace can restrict it, so
 * the sizes here are cautious.
 */
export const MAX_LENGTH = 4000;
export const ALT_LENGTH = 1000;

/** The main post's address isn't known while writing; room for a long one. */
export const LINK_LENGTH = 80;

export const IMAGE = {
  types: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  maxBytes: 20_000_000,
};
export const VIDEO = {
  types: ["video/mp4", "video/quicktime"],
  maxBytes: 100_000_000,
};
