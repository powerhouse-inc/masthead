/** Which `contentRevision` an editor may name next. */
import type {
  Answer,
  PostDoc,
  PostState,
  Refusal,
  Revised,
  Seen,
  SeenPlace,
  SeenStep,
  SeenWithPlaces,
} from "./newsroom.js";
import { fieldsOf, isSaved, type Words } from "./words.js";

const CONFLICTS = {
  text: "Somebody has changed this text at the same time.",
  review:
    "Somebody has reviewed this post at the same time, so nothing was changed. Read the review first.",
  place:
    "Somebody has changed or decided about this place at the same time, so nothing was changed. Look at it again.",
};

/**
 * What every newsroom answers if something isn't any more what somebody saw.
 * `newer` has to come from the same copy as the snapshot: `revision` can differ
 * between copies, and the page ignores a lower one.
 */
export const conflictWith = (
  newer: PostDoc,
  about: keyof typeof CONFLICTS = "text",
): Refusal => ({ code: "CONFLICT", message: CONFLICTS[about], newer });

/** What to name with a change that was made on this post. */
export const seenIn = (state: PostState): SeenWithPlaces => ({
  contentRevision: state.contentRevision,
  seenReviews: state.reviews.length,
  seenPlaces: state.destinations.map(({ channelId, delayMinutes }) => {
    const delivery = state.deliveries.find(
      (one) => one.channelId === channelId,
    );
    return { channelId, delayMinutes, ...(delivery && { at: delivery.at }) };
  }),
});

/** Whether each of these places is still as somebody saw it. */
export const arePlacesAsSeen = (
  { destinations, deliveries }: PostState,
  seen: readonly SeenPlace[],
): boolean =>
  seen.every(({ channelId, delayMinutes, at }) => {
    const isIt = (one: { channelId: string }) => one.channelId === channelId;
    const place = destinations.find(isIt);
    return (
      place !== undefined &&
      (delayMinutes === undefined || delayMinutes === place.delayMinutes) &&
      (at === undefined || at === deliveries.find(isIt)?.at)
    );
  });

/**
 * Call this after `addMedia` and `setCover`, which go through
 * whatever somebody else has changed meanwhile. `mine` is the revision of the
 * text on the screen, and `newest` the post as the snapshot has it now.
 *
 * It ends in the revision to name in the next edit. If the text on the screen
 * was an older one, it ends in a conflict instead: naming the new revision would
 * overwrite words that this person has never seen.
 */
export const revisionAfter = (
  mine: number,
  { madeOn, contentRevision }: Revised,
  newest: PostDoc,
): Answer<number> =>
  madeOn === mine
    ? { ok: true, value: contentRevision }
    : { ok: false, error: conflictWith(newest) };

/**
 * Whether a `CONFLICT` is only about a review that has come in since. The text
 * is the same, and so is what one wanted to do with it. But the post may be
 * approved by now, and then it is a question.
 */
export const isReviewSince = (
  { contentRevision, seenReviews }: Seen,
  { state }: PostDoc,
): boolean =>
  state.contentRevision === contentRevision &&
  state.reviews.length !== seenReviews;

const placesSeen = ({ destinations }: PostState): SeenPlace[] =>
  destinations.map(({ channelId, delayMinutes }) => ({
    ...{ channelId, delayMinutes },
  }));

/** What to name when somebody takes a post back or puts it away. */
export const stepSeen = (state: PostState): SeenStep => ({
  status: state.status,
  contentRevision: state.contentRevision,
  seenReviews: state.reviews.length,
  seenPlaces: placesSeen(state),
});

/**
 * With whom a `CONFLICT` is. It can be with oneself: another change of one's own
 * was faster, or the edit did arrive and only its answer got lost. `was` are the
 * texts that the edit was made on, `sent` what it made of them, and `now` those
 * in `newer`, as `wordsOf` gives them. Only words are compared: a file that has
 * come in meanwhile is nobody's text, and would make them look like another's.
 *
 * - `arrived`: the edit is in, and there is nothing left to send.
 * - `again`: nobody else has changed the text. Send the edit again.
 * - `theirs`: these are somebody else's words, and this person hasn't seen them.
 *
 * After the first two, name the revision of `newer`.
 */
export function afterConflict(
  was: Words,
  sent: Words,
  now: Words,
): "arrived" | "again" | "theirs" {
  // One that is only there now is that of a new place or file.
  const known = fieldsOf(was).filter((field) => field in now);
  const isAll = (other: Words) =>
    known.every((field) => isSaved(field, now[field], other[field]));
  return isAll(sent) ? "arrived" : isAll(was) ? "again" : "theirs";
}
