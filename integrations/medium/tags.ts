/** The tags as Medium takes them, for the module and the piece. */
import { countCodePoints } from "../../lib/text.js";
import { MAX_TAGS, TAG_LENGTH, USED_TAGS } from "./limits.js";

const given = (tags: readonly string[]) =>
  tags.map((tag) => tag.trim()).filter(Boolean);

export const tagsOf = (tags: readonly string[]) =>
  given(tags).slice(0, MAX_TAGS);

export const lostTags = (tags: readonly string[]) => ({
  leftOut: given(tags).filter(
    (tag, at) => at >= USED_TAGS || countCodePoints(tag) > TAG_LENGTH,
  ),
  shortened: [],
});
