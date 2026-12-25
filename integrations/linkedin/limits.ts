/**
 * What LinkedIn takes, for the module and the piece.
 *
 * Read on 2026-12-25:
 * - https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/ugc-post-api:
 *   3,000 characters. The page of the newer Posts interface, which the piece
 *   uses, only says that there is a limit
 * - https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api:
 *   JPG, GIF and PNG, less than 36,152,320 pixels, and 4,086 characters of alt
 *   text. For the image of a link it must be less than that
 * - https://www.linkedin.com/help/linkedin/answer/a527229: 5 MB for an image.
 *   The page of the interface publishes no size
 * - https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/multiimage-post-api:
 *   up to 20 images
 * - https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api:
 *   MP4, 3 seconds to 30 minutes, up to 500 MB
 * - https://learn.microsoft.com/en-us/linkedin/marketing/integrations/ads/advertising-targeting/version/article-ads-integrations:
 *   a link's title has less than 400 characters, its description less than 4,086
 */
export const MAX_LENGTH = 3000;
export const MAX_IMAGES = 20;
export const TITLE_LENGTH = 399;
export const DESCRIPTION_LENGTH = 4085;
export const ALT_LENGTH = 4085;

/** The main post's address isn't known while writing; room for a long one. */
export const LINK_LENGTH = 80;

export const IMAGE = {
  types: ["image/jpeg", "image/png", "image/gif"],
  maxBytes: 5_000_000,
  maxAlt: ALT_LENGTH,
};
export const VIDEO = {
  types: ["video/mp4"],
  maxBytes: 500_000_000,
  maxAlt: ALT_LENGTH,
  minSeconds: 3,
  maxSeconds: 1800,
};
