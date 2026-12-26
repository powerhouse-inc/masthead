/** The tags as Ghost takes them, for the piece and the preview. */

/** A name that starts with `#` would make a hidden tag. */
export const tagsOf = (tags: readonly string[]): string[] =>
  [...new Set(tags.map((tag) => tag.trim().replace(/^#+/, "")))].filter(
    Boolean,
  );
