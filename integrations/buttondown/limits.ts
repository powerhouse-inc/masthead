/**
 * What Buttondown takes, for the module and the piece.
 *
 * Read on 2026-12-25:
 * - https://docs.buttondown.com/api-emails-create: 2,000 characters for a subject
 * Buttondown publishes no limit for a picture that is loaded from elsewhere, so
 * the size is cautious: people open emails on their phones. Many mail programs
 * don't show WebP.
 */
export const SUBJECT_LENGTH = 2000;

export const IMAGE = {
  types: ["image/jpeg", "image/png", "image/gif"],
  maxBytes: 2_000_000,
};
