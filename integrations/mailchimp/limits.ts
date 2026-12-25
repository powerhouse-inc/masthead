/**
 * What Mailchimp takes, for the module and the piece.
 *
 * Read on 2026-12-25:
 * - https://mailchimp.com/help/create-a-regular-email-campaign/: 150 characters
 *   for a subject, and as many for the preview text
 * Mailchimp publishes no limit for a picture that is loaded from elsewhere, so
 * the size is cautious: people open emails on their phones. Many mail programs
 * don't show WebP.
 */
export const SUBJECT_LENGTH = 150;
export const PREVIEW_LENGTH = 150;

export const IMAGE = {
  types: ["image/jpeg", "image/png", "image/gif"],
  maxBytes: 2_000_000,
};
