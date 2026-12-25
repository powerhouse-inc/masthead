/** The tags as Medium takes them, for the module and the piece. */
import { countCodePoints } from "../../lib/text.js";
import type { LostTags } from "../types.js";
import { MAX_TAGS, TAG_LENGTH, USED_TAGS } from "./limits.js";

const given = (tags: readonly string[]) =>
  tags.map((tag) => tag.trim()).filter(Boolean);

export const tagsOf = (tags: readonly string[]) =>
  given(tags).slice(0, MAX_TAGS);

export function lostTags(tags: readonly string[]): LostTags {
  const all = given(tags);
  return {
    tooMany: all.slice(USED_TAGS),
    tooLong: all
      .slice(0, USED_TAGS)
      .filter((tag) => countCodePoints(tag) > TAG_LENGTH),
    noLetters: [],
    shortened: [],
  };
}
