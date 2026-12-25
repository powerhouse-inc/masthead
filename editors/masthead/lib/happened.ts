/** What has happened to a post, in a sentence. */
import { approvalState } from "../../../document-models/post/approval.js";
import { isAfter } from "../../../document-models/post/times.js";
import type { PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { slotOf } from "./standing.js";
import { capital, joined } from "./time.js";
import { awaitsReviewBy } from "./waiting.js";

/**
 * Why it didn't go out at its slot. That is about the moment of the slot, so
 * what somebody did only later is no reason.
 */
export function missedBecause(state: PostState): string {
  const { status, missedReason, approvedAt, reviews, schedule } = state;
  // Without it, the post was approved too late and still has its slot.
  const slotAt = state.missedAt ?? schedule?.slotAt;
  const because = (reason: string) => `${reason}, so it did not go out.`;
  const wasLater = (at: string) => slotAt !== undefined && isAfter(at, slotAt);
  if (missedReason === "TOO_LATE") {
    return because("The server didn’t get to it within two hours of its slot");
  }
  if (approvedAt) {
    return because(
      wasLater(approvedAt)
        ? "It was approved after its slot"
        : "Its approval didn’t satisfy the review rules at its slot",
    );
  }
  if (status === "IDEA" || status === "DRAFT") {
    return because("It wasn’t ready in time");
  }
  const request = reviews.findLast(
    ({ verdict }) => verdict === "REQUEST_CHANGES",
  );
  if (status === "CHANGES_REQUESTED" && request && !wasLater(request.at)) {
    return because("The change that was asked for didn’t come in time");
  }
  return because("Nobody approved it in time");
}

/** Why this person has to read it, and until when. Null if they needn't. */
export function askedFor(
  state: PostState,
  room: Room,
  now: number,
): string | null {
  const { me, rules, shortName, times } = room;
  if (!awaitsReviewBy(state, me.id, rules)) return null;
  const { missing, changesRequestedBy } = approvalState(state, rules);
  const writers = state.contributors
    .filter(({ id }) => id !== me.id)
    .map(({ id }) => capital(shortName(id)));
  const why = changesRequestedBy.includes(me.id)
    ? "You asked for a change, and now it is back with you."
    : state.returnReason
      ? `It was approved before, but it came back: ${state.returnReason}`
      : missing === 0
        ? "All of it was approved before and hasn’t changed. Somebody has to confirm it."
        : writers.length === 0
          ? "You wrote it, and here you may approve your own words."
          : `${joined(writers)} ${writers.length > 1 ? "ask" : "asks"} you to read it.`;
  const at = slotOf(state);
  const when =
    at === null
      ? "It goes out once it has a slot."
      : at <= now
        ? "Its slot has just passed, so it needs a new one, too."
        : `It goes out ${times.whenAt(at, now)} if it is approved by then.`;
  return `${why} ${when}`;
}

/** For somebody who had it open: what others did that ends their turn. */
export function happenedTo(state: PostState, room: Room): string {
  const last = state.reviews.at(-1);
  const who = last ? capital(room.shortName(last.reviewer.id)) : "Somebody";
  const has = who === "You" ? "have" : "has";
  switch (state.status) {
    case "APPROVED":
      return `${who} ${has} approved it meanwhile.`;
    case "CHANGES_REQUESTED":
      return `${who} ${has} sent it back meanwhile.`;
    case "IDEA":
    case "DRAFT":
      return "It was taken back meanwhile, to go on writing.";
    case "PUBLISHING":
    case "PUBLISHED":
      return "It has gone out meanwhile.";
    case "ARCHIVED":
      return "It was put away meanwhile.";
    case "IN_REVIEW":
      return "It doesn’t need your answer any more.";
  }
}
