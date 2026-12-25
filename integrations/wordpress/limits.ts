/**
 * What WordPress takes, for the module and the piece. WordPress sets no limit
 * on a post's length. How large an upload may be depends on the server
 * (https://developer.wordpress.org/advanced-administration/wordpress/wp-config/,
 * read on 2026-12-25, and the server's own `upload_max_filesize`), so these are
 * the types WordPress takes by default and the size Masthead has.
 */
export const IMAGE = {
  types: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  maxBytes: 8 * 1024 * 1024,
};
