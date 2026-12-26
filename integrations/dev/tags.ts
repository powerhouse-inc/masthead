/** The tags as DEV takes them, for the module and the piece. */
import { spellSigns } from "../../lib/text.js";
import type { LostTags } from "../types.js";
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

export function lostTags(tags: readonly string[]): LostTags {
  const sent = new Set(tagsOf(tags));
  const words = tags
    .filter((tag) => tag.trim() !== "")
    .map((tag) => ({ tag, word: wordOf(tag) }));
  const named = (which: (word: string) => boolean) =>
    words.filter(({ word }) => which(word)).map(({ tag }) => tag);
  return {
    tooMany: named((word) => word !== "" && !sent.has(cut(word))),
    tooLong: [],
    noLetters: named((word) => word === ""),
    shortened: named((word) => word.length > TAG_LENGTH && sent.has(cut(word))),
  };
}
