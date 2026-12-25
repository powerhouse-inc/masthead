/** The tags as Hashnode takes them, for the module and the piece. */
import { spellSigns } from "../../lib/text.js";
import type { LostTags } from "../types.js";
import { MAX_TAGS } from "./limits.js";

/** Hashnode names a tag by its slug, and creates those it doesn't know. */
const slugOf = (tag: string) =>
  spellSigns(tag.normalize("NFC"))
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");

export function tagsOf(tags: readonly string[]) {
  const bySlug = new Map<string, string>();
  for (const tag of tags) {
    const slug = slugOf(tag);
    if (slug && !bySlug.has(slug)) bySlug.set(slug, tag.trim());
  }
  return [...bySlug].slice(0, MAX_TAGS).map(([slug, name]) => ({ slug, name }));
}

export function lostTags(tags: readonly string[]): LostTags {
  const sent = new Set(tagsOf(tags).map(({ slug }) => slug));
  const given = tags.filter((tag) => tag.trim() !== "");
  return {
    tooMany: given.filter((tag) => slugOf(tag) && !sent.has(slugOf(tag))),
    tooLong: [],
    noLetters: given.filter((tag) => !slugOf(tag)),
    shortened: [],
  };
}
