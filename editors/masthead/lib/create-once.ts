/**
 * Making a post exactly once, however often somebody tries, and with what they
 * have chosen in the end.
 *
 * A try can end without anybody knowing how: the connection breaks, or the page
 * is reloaded while it is on its way. The next one names the same origin, so the
 * server ends in the same post. If the choice has changed since, that post is
 * brought up to date. If somebody has written in it meanwhile, it is left alone.
 */
import type {
  Answer,
  Answering,
  CreatedPost,
  NewPost,
  PostDoc,
  PostState,
  Ready,
  Refusal,
  Snapshot,
} from "./newsroom.js";
import { newNonce } from "./once.js";
import type { PlaceChoice } from "./picking.js";
import { samePlaces } from "./presets.js";
import { refusalOf } from "./refusals.js";

/** A new post as it was chosen. It can be kept as JSON. */
export interface Wanted {
  title: string;
  brief: string;
  status: NewPost["status"];
  destinations: readonly PlaceChoice[];
  slot: { at: number; slotId: string | null } | null;
}

/** All tries for one post. */
export interface Attempt {
  /** See `NewPost`. */
  origin: string;
  /** What each of them asked for. */
  tries: Wanted[];
}

export const freshAttempt = (): Attempt => ({
  origin: newNonce(),
  tries: [],
});

type Slot = Wanted["slot"];

const slotIn = ({ schedule }: PostState): Slot =>
  schedule
    ? { at: Date.parse(schedule.slotAt), slotId: schedule.slotId ?? null }
    : null;

const sameSlot = (one: Slot, other: Slot) =>
  one?.at === other?.at && one?.slotId === other?.slotId;

const choiceOf = (slot: NonNullable<Slot>) => ({
  at: new Date(slot.at),
  slotId: slot.slotId ?? undefined,
});

const isWish = (state: PostState, wanted: Wanted) =>
  state.title === wanted.title &&
  state.brief === wanted.brief &&
  samePlaces(state.destinations, wanted.destinations) &&
  sameSlot(slotIn(state), wanted.slot);

export const sameWish = (one: Wanted, other: Wanted) =>
  one.title === other.title &&
  one.brief === other.brief &&
  one.status === other.status &&
  samePlaces(one.destinations, other.destinations) &&
  sameSlot(one.slot, other.slot);

/**
 * Whether the post holds only what these tries have put in it. They may have
 * broken off in the middle, so each part counts by itself.
 */
function isAsLeft(state: PostState, tries: readonly Wanted[]): boolean {
  const slot = slotIn(state);
  const isEmpty =
    state.body === "" &&
    state.excerpt === "" &&
    state.slug == null &&
    state.tags.length === 0 &&
    state.media.length === 0 &&
    state.reviews.length === 0 &&
    state.comments.length === 0 &&
    state.destinations.every(({ text, mediaId }) => !text && !mediaId);
  return (
    isEmpty &&
    tries.some(({ status }) => status === state.status) &&
    tries.some(({ title }) => title === state.title) &&
    tries.some(({ brief }) => brief === state.brief) &&
    tries.some((one) => samePlaces(one.destinations, state.destinations)) &&
    (slot === null || tries.some((one) => sameSlot(one.slot, slot)))
  );
}

/**
 * The posts, without one that an earlier try may have made unheard. Its slot is
 * free for the next try, which is about the same post.
 */
export const withoutOurs = (
  posts: readonly PostDoc[],
  { tries }: Attempt,
  me: string,
): readonly PostDoc[] =>
  tries.length === 0
    ? posts
    : posts.filter(
        ({ state }) => state.author?.id !== me || !isAsLeft(state, tries),
      );

/** Changes the post to what is wanted now. */
async function broughtUpTo(
  { actions }: Ready,
  made: CreatedPost,
  state: PostState,
  wanted: Wanted,
): Promise<Answer<CreatedPost>> {
  const { postId } = made;
  let revision = state.contentRevision;
  if (state.title !== wanted.title) {
    const { title } = wanted;
    const answer = await actions.editPost(postId, { title }, revision);
    if (!answer.ok) return answer;
    revision = answer.value;
  }
  if (!samePlaces(state.destinations, wanted.destinations)) {
    const { destinations } = wanted;
    const answer = await actions.setDestinations(
      postId,
      destinations,
      revision,
    );
    if (!answer.ok) return answer;
  }
  if (state.brief !== wanted.brief) {
    const answer = await actions.editBrief(postId, wanted.brief);
    if (!answer.ok) return answer;
  }
  let withoutSlot: Refusal | null = null;
  if (!sameSlot(slotIn(state), wanted.slot)) {
    const answer = wanted.slot
      ? await actions.schedule(postId, choiceOf(wanted.slot))
      : await actions.unschedule(postId);
    if (!answer.ok && answer.error.code !== "SLOT_TAKEN") return answer;
    if (!answer.ok) withoutSlot = answer.error;
  }
  return { ok: true, value: { ...made, withoutSlot } };
}

/**
 * Makes the post, or ends in the one that an earlier try has made. `attempt` is
 * changed on the way, and `keep` is called each time, before anything is sent,
 * so that it can be kept over a reload.
 */
export async function createOnce(
  latest: () => Snapshot,
  wanted: Wanted,
  attempt: Attempt,
  keep: (attempt: Attempt) => void = () => undefined,
): Answering<CreatedPost> {
  const ready = latest();
  if (ready.status !== "ready") {
    return { ok: false, error: refusalOf({ code: "SIGNED_OUT" }) };
  }
  const send = () => {
    const { slot, ...rest } = wanted;
    return ready.actions.createPost({
      ...rest,
      slot: slot ? choiceOf(slot) : undefined,
      origin: attempt.origin,
    });
  };
  const isAgain = attempt.tries.some((one) => sameWish(one, wanted));
  if (!isAgain) attempt.tries = [...attempt.tries, wanted];
  keep(attempt);

  const answer = await send();
  if (!answer.ok || answer.value.withoutSlot) return answer;
  const { postId } = answer.value;
  const now = latest();
  const post =
    now.status === "ready" ? now.posts.find(({ id }) => id === postId) : null;
  if (!post || now.status !== "ready" || isWish(post.state, wanted)) {
    return answer;
  }
  if (isAsLeft(post.state, attempt.tries)) {
    return broughtUpTo(now, answer.value, post.state, wanted);
  }
  // Somebody has gone on with it. The same wish again means that post.
  if (isAgain) return answer;
  attempt.origin = newNonce();
  attempt.tries = [wanted];
  keep(attempt);
  return send();
}
