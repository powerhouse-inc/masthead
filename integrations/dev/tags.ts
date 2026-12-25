/** The tags as DEV takes them, for the module and the piece. */
import { spellSigns } from "../../lib/text.js";
import { MAX_TAGS, TAG_LENGTH } from "./limits.js";

/** A tag of DEV is one word of letters and digits. */
const wordOf = (tag: string) =>
  spellSigns(tag.normalize("NFC"))
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

const cut = (word: string) => word.slice(0, TAG_LENGTH);

export const tagsOf = (tags: readonly string[]): string[] =>
  [...new Set(tags.map((tag) => cut(wordOf(tag))).filter(Boolean))].slice(
    0,
    MAX_TAGS,
  );

export function lostTags(tags: readonly string[]) {
  const sent = new Set(tagsOf(tags));
  const given = tags.filter((tag) => tag.trim() !== "");
  return {
    leftOut: given.filter((tag) => !sent.has(cut(wordOf(tag)))),
    shortened: given.filter(
      (tag) => wordOf(tag).length > TAG_LENGTH && sent.has(cut(wordOf(tag))),
    ),
  };
}
