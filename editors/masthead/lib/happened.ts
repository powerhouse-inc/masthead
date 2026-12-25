/** What has happened to a post, in a sentence. */
import { isAfter } from "../../../document-models/post/times.js";
import type { PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { capital } from "./time.js";

/** Why it didn't go out at its slot. */
export function missedBecause(state: PostState): string {
  const { status, missedReason, missedAt, approvedAt } = state;
  const because = (reason: string) => `${reason}, so it did not go out.`;
  if (missedReason === "TOO_LATE") {
    return because("The server didn’t get to it within two hours of its slot");
  }
  if (approvedAt && missedAt) {
    return because(
      isAfter(approvedAt, missedAt)
        ? "It was approved after its slot"
        : "Its approval didn’t satisfy the review rules at its slot",
    );
  }
  if (status === "CHANGES_REQUESTED") {
    return because("The change that was asked for didn’t come in time");
  }
  if (status === "IDEA" || status === "DRAFT") {
    return because("It wasn’t finished in time");
  }
  return because("Nobody approved it in time");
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
