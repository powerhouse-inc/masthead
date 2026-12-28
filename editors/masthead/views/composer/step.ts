/** What can happen to a post next, for this person, and what stands in the way. */
import type { Problem } from "../../../../lib/compose.js";
import { can } from "../../../../lib/roles.js";
import { needsOf, type Need } from "../../lib/needs.js";
import type { PostDoc, PostState } from "../../lib/newsroom.js";
import type { Room } from "../../lib/room.js";
import { isApproved, slotOf } from "../../lib/standing.js";
import { joined } from "../../lib/time.js";
import { awaitsReviewBy } from "../../lib/waiting.js";
import { isOfPost, problemSays } from "../../lib/now.js";
import { grouped, spotOf } from "./advice.js";
import { goalAt, type Goal } from "./goal.js";

export type Step =
  /** Ask for a review, for the first time or again. */
  | "submit"
  | "judge"
  /** It is in review, and somebody else's turn. */
  | "wait"
  /** Approved once, but not by the rules of today. */
  | "resubmit"
  | "approved"
  | "out"
  | "restore";

export function stepOf(state: PostState, room: Room): Step {
  switch (state.status) {
    case "IDEA":
    case "DRAFT":
    case "CHANGES_REQUESTED":
      return "submit";
    case "IN_REVIEW":
      return awaitsReviewBy(state, room.me.id, room.rules) ? "judge" : "wait";
    case "APPROVED":
      return isApproved(state, room.rules) ? "approved" : "resubmit";
    case "PUBLISHING":
    case "PUBLISHED":
      return "out";
    case "ARCHIVED":
      return "restore";
  }
}

/** What is decided or done in the review, and not in the text or the settings. */
const DONE_THERE = new Set<Need["kind"]>([
  "review",
  "reapprove",
  "review-place",
  "handoff",
  "no-link",
  "failed",
  "unclear",
]);

/** Whether the review asks this person for something, by the rule of the Desk. */
export const asksHere = (post: PostDoc, room: Room, now: number): boolean =>
  needsOf([post], room, now).some(
    ({ kind }) =>
      DONE_THERE.has(kind) ||
      // All that is left then is to leave the place out.
      (kind === "unfit" && post.state.status === "PUBLISHING"),
  );

export interface Obstacle {
  /** Where it can be changed: see `goal.ts`. */
  goal: Goal;
  text: string;
}

/** What has to change before anybody can review it, each said once. */
export function obstaclesOf(
  problems: readonly Problem[],
  room: Room,
): Obstacle[] {
  const isStart = ({ code }: Problem) =>
    code === "title-missing" || code === "no-text";
  // The title makes the address as soon as there is some text.
  const makesAddress = problems.some(isStart);
  const stops = grouped(
    problems.filter(
      ({ level, code }) =>
        level === "stop" && !(makesAddress && code === "address-missing"),
    ),
  );
  return stops.map(({ channelIds, message, code }): Obstacle => {
    const [first = null] = channelIds;
    const spot = code.startsWith("alt-") ? "alt" : spotOf({ code });
    const isShared = isOfPost(code) || first === null;
    const names = () => joined(channelIds.map(room.channelName));
    return {
      goal: goalAt(first, spot),
      text: isShared
        ? message
        : problemSays({ channelId: first, code, message }, names),
    };
  });
}

/** Whether this person may ask for a review, and take the post back. */
export const maySubmit = ({ state }: PostDoc, { me }: Room): boolean =>
  can(me.role, "submitPost", state.author?.id === me.id);

/** What becomes of it if nobody approves it in time. */
export function withoutApproval(
  state: PostState,
  room: Room,
  now: number,
): string | null {
  const at = slotOf(state);
  if (at === null) return "It has no slot yet.";
  if (at <= now) return "Its slot has passed.";
  return `If nobody approves it by ${room.times.when(at, now)}, it won’t go out.`;
}
