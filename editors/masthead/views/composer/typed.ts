/** The post as it is on the screen: the server's, with what is typed since. */
import { authorsAfter } from "../../lib/authors.js";
import { blackVersion } from "../../lib/approved.js";
import { coverageOf } from "../../lib/coverage.js";
import type { Destination, PostDoc } from "../../lib/newsroom.js";
import type { Room } from "../../lib/room.js";
import { tagsIn, wordsOf, type Field, type Words } from "../../lib/words.js";
import type { DraftView } from "./draft.js";

/** The post with these words in it, as saving them would make it. */
export function asTyped(
  { post, words }: Pick<DraftView, "post" | "words">,
  me: string,
): PostDoc {
  const { state } = post;
  const of = (field: Field, or: string) => words[field] ?? or;
  const typed = {
    ...state,
    title: of("title", state.title),
    slug: of("slug", state.slug ?? "").trim() || null,
    excerpt: of("excerpt", state.excerpt),
    body: of("body", state.body),
    brief: of("brief", state.brief),
    tags: tagsIn(of("tags", state.tags.join(", "))),
    destinations: state.destinations.map((place) => {
      const text = words[`text:${place.channelId}`] ?? place.text ?? "";
      return { ...place, text: text.trim() === "" ? null : text };
    }),
    media: state.media.map((file) => ({
      ...file,
      alt: of(`alt:${file.id}`, file.alt),
    })),
  };
  const authors = authorsAfter(post.authors, wordsOf(state), words, me);
  return { ...post, state: typed, authors };
}

/**
 * Where typing goes in the tab of a place: into its own text, or into the
 * post's if it uses that one. Null for a teaser without a text, which goes out
 * with the title and the link.
 */
export function fieldOf(
  { channelId, role }: Pick<Destination, "channelId" | "role">,
  words: Words,
): Field | null {
  const own: Field = `text:${channelId}`;
  if (words[own]?.trim()) return own;
  return role === "TEASER" ? null : "body";
}

/** The approved text for each field, or null if nothing counts as approved. */
export function approvedWords(post: PostDoc, room: Room): Words | null {
  const version = blackVersion(post, room.rules);
  if (!version) return null;
  const words: Partial<Record<Field, string>> = {
    ...wordsOf({ ...post.state, ...version }),
  };
  // What a place would have got: its own text, or what was made for it.
  for (const { channelId, approved } of coverageOf(post, room).places) {
    if (approved === null) delete words[`text:${channelId}`];
    else words[`text:${channelId}`] = approved;
  }
  return words;
}
