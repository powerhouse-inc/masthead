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
import { seenIn } from "./revision.js";
import { slotOf, titleOf } from "./standing.js";

/** A new post as it was chosen. It can be kept as JSON. */
export interface Wanted {
  title: string;
  brief: string;
  status: NewPost["status"];
  destinations: readonly PlaceChoice[];
  slot: { at: number; slotId: string | null } | null;
}

/** All tries for one post. It can be kept as JSON, too. */
export interface Attempt {
  /** See `NewPost`. */
  origin: string;
  /** What each of them asked for. */
  tries: Wanted[];
  /** Posts that looked just like it before it was sent, and aren't it. */
  before: string[];
  /** The post itself, once an answer has named it. */
  postId: string | null;
  /** The post was made without its slot, which is still to be asked for. */
  owesSlot: boolean;
}

export const freshAttempt = (): Attempt => ({
  origin: newNonce(),
  tries: [],
  before: [],
  postId: null,
  owesSlot: false,
});

type Slot = Wanted["slot"];

const sameSlot = (one: Slot, other: Slot) =>
  one?.at === other?.at && one?.slotId === other?.slotId;

const choiceOf = (slot: NonNullable<Slot>) => ({
  at: new Date(slot.at),
  slotId: slot.slotId ?? undefined,
});

/** Its words and places, which is all that somebody can lose. */
type Words = Pick<Wanted, "title" | "brief" | "destinations">;

export const sameWords = (one: Words, other: Words) =>
  one.title === other.title &&
  one.brief === other.brief &&
  samePlaces(one.destinations, other.destinations);

export const sameWish = (one: Wanted, other: Wanted) =>
  sameWords(one, other) &&
  one.status === other.status &&
  sameSlot(one.slot, other.slot);

/**
 * Whether the post holds only what these tries have put in it. They may have
 * broken off in the middle, so each part counts by itself.
 */
export function isAsLeft(state: PostState, tries: readonly Wanted[]): boolean {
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
    tries.some((one) => samePlaces(one.destinations, state.destinations))
  );
}

/** The post that these tries have made, if the snapshot shows which one it is. */
export function oursIn(
  posts: readonly PostDoc[],
  { tries, before, postId }: Attempt,
  me: string,
): PostDoc | null {
  const isOurs = ({ id, state }: PostDoc) =>
    postId === null
      ? state.author?.id === me &&
        !before.includes(id) &&
        isAsLeft(state, tries)
      : id === postId;
  return posts.find(isOurs) ?? null;
}

/** All the others. The slot of our own is free for the next try. */
export function withoutOurs(
  posts: readonly PostDoc[],
  attempt: Attempt,
  me: string,
): readonly PostDoc[] {
  const ours = oursIn(posts, attempt, me);
  return ours ? posts.filter((post) => post !== ours) : posts;
}

// ── making it ─────────────────────────────────────────────────────────────

const LOOKS = 100;
const LOOK = 100;

/**
 * The post in the snapshot. A newsroom holds it once it has answered, so this
 * only waits if one doesn't keep that promise.
 */
async function seen(latest: () => Snapshot, postId: string) {
  for (let look = 0; look < LOOKS; look++) {
    const ready = latest();
    const post =
      ready.status === "ready" && ready.posts.find(({ id }) => id === postId);
    if (post) return { ready, post };
    await new Promise((resolve) => setTimeout(resolve, LOOK));
  }
  return null;
}

/** Gives the post the words that are wanted now. */
async function reworded(
  { actions }: Ready,
  { id, state }: PostDoc,
  { title, brief, destinations }: Wanted,
): Promise<Answer<unknown>> {
  let revision = state.contentRevision;
  if (state.title !== title) {
    const answer = await actions.editPost(id, { title }, revision);
    if (!answer.ok) return answer;
    revision = answer.value;
  }
  if (!samePlaces(state.destinations, destinations)) {
    const on = { ...seenIn(state), contentRevision: revision };
    const answer = await actions.setDestinations(id, destinations, on);
    if (!answer.ok) return answer;
  }
  if (state.brief !== brief) {
    const answer = await actions.editBrief(id, brief, state.brief);
    if (!answer.ok) return answer;
  }
  return { ok: true, value: null };
}

/** Why a post that had its slot has none any more. */
function lostSlot(ready: Ready, postId: string, slot: NonNullable<Slot>) {
  const other = ready.posts.find(
    ({ id, state }) =>
      id !== postId && state.status !== "ARCHIVED" && slotOf(state) === slot.at,
  );
  return other
    ? {
        code: "SLOT_TAKEN" as const,
        message: `“${titleOf(other)}” has this slot now.`,
      }
    : {
        code: "REFUSED" as const,
        message: "Somebody has taken it out of its slot meanwhile.",
      };
}

/**
 * Makes the post, or ends in the one that an earlier try has made, with the
 * words and the slot that are wanted now. `attempt` is changed on the way, and
 * `keep` is called each time, before anything is sent, so that it can be kept
 * over a reload.
 *
 * If it ends in a refusal, `attempt.postId` says whether the post is there.
 */
export async function createOnce(
  latest: () => Snapshot,
  wanted: Wanted,
  attempt: Attempt,
  keep: (attempt: Attempt) => void = () => undefined,
): Answering<CreatedPost> {
  const start = latest();
  if (start.status !== "ready") {
    return { ok: false, error: refusalOf({ code: "SIGNED_OUT" }) };
  }
  const { actions, me } = start;
  const earlier = attempt.tries;
  const wasThere = oursIn(start.posts, attempt, me.id) !== null;
  const isAgain = earlier.some((one) => sameWish(one, wanted));
  if (!isAgain) {
    const alike = {
      ...freshAttempt(),
      tries: [wanted],
      before: attempt.before,
    };
    const others = withoutOurs(start.posts, attempt, me.id).filter(
      (post) => oursIn([post], alike, me.id) !== null,
    );
    attempt.before = [...attempt.before, ...others.map(({ id }) => id)];
    attempt.tries = [...earlier, wanted];
  }
  keep(attempt);

  // Asked for again, a slot would come back that an editor has taken away.
  const { slot, ...words } = wanted;
  const isFirst = earlier.length === 0;
  const isOld = earlier.some((one) => sameSlot(one.slot, slot));
  const answer = await actions.createPost({
    ...words,
    slot: isFirst && slot ? choiceOf(slot) : undefined,
    origin: attempt.origin,
  });
  if (!answer.ok) {
    // Its slot was never asked for, as that comes only after this step.
    if (!isFirst && slot && !isOld) {
      attempt.owesSlot = true;
      keep(attempt);
    }
    return answer;
  }
  const { postId } = answer.value;
  attempt.postId = postId;
  if (!isFirst && !wasThere) attempt.owesSlot = true;
  keep(attempt);

  const now = await seen(latest, postId);
  if (!now) return { ok: false, error: refusalOf({ code: "FAILED" }) };
  const { ready, post } = now;
  if (!sameWords(post.state, wanted)) {
    if (!isAsLeft(post.state, attempt.tries)) {
      // Somebody has gone on with it. If it can only have been made from this
      // wish, it is that post. Otherwise these words aren't in it anywhere.
      const wasOther =
        post.state.contentRevision === answer.value.madeOn &&
        !sameWords({ ...post.state, brief: wanted.brief }, wanted);
      if (isAgain && attempt.tries.length === 1 && !wasOther) return answer;
      Object.assign(attempt, freshAttempt());
      return createOnce(latest, wanted, attempt, keep);
    }
    const changed = await reworded(ready, post, wanted);
    if (!changed.ok) return changed;
  }

  const made = (withoutSlot: Refusal | null, has = wanted.slot) => ({
    ok: true as const,
    value: { ...answer.value, slot: has && choiceOf(has), withoutSlot },
  });
  const has: Slot = answer.value.slot && {
    at: answer.value.slot.at.getTime(),
    slotId: answer.value.slot.slotId ?? null,
  };
  if (sameSlot(has, slot)) return made(null);
  // An editor has moved it.
  if (has && !attempt.tries.some((one) => sameSlot(one.slot, has))) {
    return made(null, has);
  }
  if (answer.value.withoutSlot) return made(answer.value.withoutSlot, null);
  if (!slot) {
    const freed = await actions.unschedule(postId);
    return freed.ok ? made(null) : freed;
  }
  if (isOld && !attempt.owesSlot) {
    return made(lostSlot(ready, postId, slot), null);
  }
  attempt.owesSlot = true;
  keep(attempt);
  const planned = await actions.schedule(postId, choiceOf(slot));
  if (planned.ok) return made(null);
  return planned.error.code === "SLOT_TAKEN"
    ? made(planned.error, null)
    : planned;
}
