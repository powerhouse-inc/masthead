/**
 * What people type into a post, field by field. An empty text means that there
 * is none: a place without a text uses the post's, and a post without a slug
 * has no address.
 */
import type { GlobalStateOf } from "document-model";
import type { Post } from "../document-models/post/index.js";

type PostState = GlobalStateOf<typeof Post>;

export type Field =
  | "title"
  | "slug"
  | "excerpt"
  | "tags"
  | "body"
  | "brief"
  /** A place's own text. */
  | `text:${string}`
  /** What an image or a video shows. */
  | `alt:${string}`;

export type Words = Readonly<Partial<Record<Field, string>>>;

/** Its fields, with their type. */
export const fieldsOf = (words: Words) => Object.keys(words) as Field[];

export const tagsIn = (typed: string): string[] => [
  ...new Set(
    typed
      .split(/[,\n]/)
      .map((tag) => tag.trim().replace(/^#+/, ""))
      .filter((tag) => tag !== ""),
  ),
];

export function wordsOf(state: PostState): Words {
  const words: Partial<Record<Field, string>> = {
    title: state.title,
    slug: state.slug ?? "",
    excerpt: state.excerpt,
    tags: state.tags.join(", "),
    body: state.body,
    brief: state.brief,
  };
  for (const { channelId, text } of state.destinations) {
    words[`text:${channelId}`] = text ?? "";
  }
  for (const { id, alt } of state.media) words[`alt:${id}`] = alt;
  return words;
}

/** The channel or the file that a field belongs to. */
export const idIn = (field: Field): string =>
  field.slice(field.indexOf(":") + 1);

export const isPlace = (field: Field) => field.startsWith("text:");
export const isAlt = (field: Field) => field.startsWith("alt:");

/** Whether two texts are saved as the same. */
export function isSaved(field: Field, one = "", other = ""): boolean {
  if (one === other) return true;
  if (field === "tags") {
    return tagsIn(one).join("\n") === tagsIn(other).join("\n");
  }
  if (field === "slug") return one.trim() === other.trim();
  return isPlace(field) && one.trim() === "" && other.trim() === "";
}
