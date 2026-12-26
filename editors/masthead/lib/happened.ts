/** What has happened to a post, in a sentence. */
import { approvalState } from "../../../document-models/post/approval.js";
import { isAfter } from "../../../document-models/post/times.js";
import type { PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { heldPlaces, whyHeld, whyRefused } from "./places.js";
import { isApproved, slotOf } from "./standing.js";
import { capital, joined } from "./time.js";
import { awaitsReviewBy } from "./waiting.js";

/**
 * Why it didn't go out at its slot, and why it won't at the next one either, if
 * so. The first is about the moment of the slot, so what somebody did only
 * later is no reason.
 */
export function missedBecause(state: PostState, room: Room): string {
  const { status, missedReason, approvedAt, reviews, schedule } = state;
  // Without it, the post was approved too late and still has its slot.
  const slotAt = state.missedAt ?? schedule?.slotAt;
  const wasLater = (at: string) => slotAt !== undefined && isAfter(at, slotAt);
  const again = "Without a change it will miss its next slot, too.";
  const refused = whyRefused(state, room);
  const because = (reason: string) =>
    [
      `${reason}, so it did not go out.`,
      ...(refused === null ? [] : [refused, again]),
    ].join(" ");
  if (missedReason === "TOO_LATE") {
    return because("The server didn’t get to it within two hours of its slot");
  }
  if (approvedAt && wasLater(approvedAt)) {
    return because("It was approved after its slot");
  }
  if (approvedAt) {
    const why = whyRefused(state, room, "It couldn’t go out as it was");
    if (why !== null) return `${why} ${again}`;
    return because(
      isApproved(state, room.rules)
        ? "Something about it didn’t pass the checks at its slot"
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
  const { me, rules, shortName } = room;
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
  return `${why} ${onceApproved(state, room, now)}`;
}

/** What comes of an approval: when it goes out, and what gets nothing. */
function onceApproved(state: PostState, room: Room, now: number): string {
  const then: PostState = { ...state, status: "APPROVED" };
  return [planOf(then, room, now), ...whyHeld(then, room)].join(" ");
}

function planOf(then: PostState, room: Room, now: number): string {
  const at = slotOf(then);
  if (at !== null && at <= now) {
    return "Its slot has just passed, so it needs a new one, too.";
  }
  const when = at === null ? null : room.times.whenAt(at, now);
  if (heldPlaces(then, room).length < then.destinations.length) {
    return when === null
      ? "It goes out once it has a slot."
      : `It goes out ${when} if it is approved by then.`;
  }
  const slot = when === null ? "It has no slot yet" : `Its slot is ${when}`;
  // Then the reason says by itself that nothing goes out.
  if (whyRefused(then, room) !== null) return `${slot}.`;
  return when === null
    ? `${slot}, and nothing of it would go out as things are.`
    : `${slot}, but nothing of it goes out as things are.`;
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
