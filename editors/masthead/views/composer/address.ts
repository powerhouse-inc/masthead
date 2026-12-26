/**
 * A post's address on the blog. Its title makes it, wherever that comes from,
 * until somebody has typed another one, so nobody has to think of it.
 */
import { useEffect, useMemo, useRef } from "react";
import { onDevice } from "../../lib/device.js";
import { createMade } from "../../lib/made.js";
import type { PostDoc, PostState } from "../../lib/newsroom.js";
import type { Room } from "../../lib/room.js";
import { slugFor } from "../../lib/slug.js";
import { useReady, useRoom } from "../../lib/use-newsroom.js";
import { fieldsOf, isPlace, type Words } from "../../lib/words.js";
import type { Draft, DraftView } from "./draft.js";

/** As long as the document takes it. */
const MAX = 80;

/** The one that no other post has. Empty if the title has no Latin letters. */
export function addressFor(title: string, others: readonly PostDoc[]): string {
  const slug = slugFor(title);
  const taken = new Set(others.map(({ state }) => state.slug));
  let free = slug;
  for (let number = 2; slug !== "" && taken.has(free); number++) {
    const end = `-${number}`;
    free = slug.slice(0, MAX - end.length).replace(/-$/, "") + end;
  }
  return free;
}

/** No other place uses it. */
export const isOnBlog = ({ destinations }: PostState, room: Room): boolean =>
  destinations.some(
    ({ channelId }) => room.moduleOf(channelId)?.delivery.kind === "blog",
  );

const OPEN = new Set<PostState["status"]>([
  "IDEA",
  "DRAFT",
  "CHANGES_REQUESTED",
]);

/** What to put in for this person, or null if there is nothing to put in. */
export function missingAddress(
  state: PostState,
  words: Words,
  room: Room,
  others: readonly PostDoc[],
): string | null {
  const has = (text: string | undefined) => (text ?? "").trim() !== "";
  if (has(words.slug) || !has(words.title) || !isOnBlog(state, room)) {
    return null;
  }
  // Nothing changes because somebody only looks at it.
  const hasText =
    has(words.body) ||
    fieldsOf(words).some((field) => isPlace(field) && has(words[field]));
  const { id } = room.me;
  const isWriter =
    state.author?.id === id || state.contributors.some((one) => one.id === id);
  if (!OPEN.has(state.status) || !hasText || !isWriter) return null;
  return addressFor(words.title ?? "", others) || null;
}

/**
 * Whether somebody has taken the address out: it is gone although the title
 * would make one. With an empty title, it has only gone along.
 */
export const isTakenOut = (words: Words): boolean =>
  (words.slug ?? "").trim() === "" && slugFor(words.title ?? "") !== "";

/** Keeps the address with the title. Gives what the title calls when typed. */
export function useAddress(draft: Draft, view: DraftView, isLocked: boolean) {
  const { posts, publication } = useReady();
  const { id } = publication;
  const room = useRoom();
  const { me } = room;
  const { post, words } = view;
  const { state, approved } = post;
  const others = useMemo(
    () => posts.filter(({ id }) => id !== post.id),
    [posts, post.id],
  );
  /** Whoever takes it out wants another one, or none, also after a reload. */
  const without = useMemo(
    () => createMade(onDevice, `masthead:no-address:${id}:${me.id}`),
    [id, me.id],
  );
  const had = useRef(false);
  useEffect(() => {
    if ((words.slug ?? "") !== "") had.current = true;
    else if (had.current && isTakenOut(words)) without.add([post.id]);
    if (isLocked || had.current || without.has(post.id)) return;
    const missing = missingAddress(state, words, room, others);
    if (missing !== null) draft.write("slug", missing);
  }, [draft, state, words, room, others, isLocked, without, post.id]);

  return (typed: string, before: string) => {
    // Once somebody has read it, its address is no longer the title's shadow.
    if (state.reviews.length > 0 || approved !== null) return;
    const slug = draft.view().words.slug ?? "";
    const isItsShadow = slug !== "" && slug === addressFor(before, others);
    const mayMake = slug === "" && !without.has(post.id);
    if (isItsShadow || (mayMake && isOnBlog(state, room))) {
      draft.write("slug", addressFor(typed, others));
    }
  };
}
