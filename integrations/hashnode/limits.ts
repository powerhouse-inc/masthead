/**
 * What Hashnode takes, for the module and the piece. Read on 2026-12-25 in
 * Hashnode's own description of its interface:
 * https://github.com/Hashnode/gql-skill/blob/main/skills/gql-api/references/errors-and-limits.md
 * A request has up to 100 KB, an image up to 8 MB and no SVG, a post up to 15
 * tags.
 */
export const MAX_TAGS = 15;
/** Of the 100 KB of a request, what is left for the text. */
export const MAX_TEXT_BYTES = 90_000;

export const IMAGE = {
  types: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  maxBytes: 8 * 1024 * 1024,
};

/** The bytes a text takes in a request. */
export const bytesOf = (text: string) =>
  new TextEncoder().encode(JSON.stringify(text)).length - 2;
