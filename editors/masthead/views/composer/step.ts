/** What can happen to a post next, for this person, and what stands in the way. */
import type { Problem } from "../../../../lib/compose.js";
import { can } from "../../../../lib/roles.js";
import type { PostDoc, PostState } from "../../lib/newsroom.js";
import type { Room } from "../../lib/room.js";
import { isApproved, slotOf } from "../../lib/standing.js";
import { joined } from "../../lib/time.js";
import { awaitsReviewBy } from "../../lib/waiting.js";
import { problemSays } from "../../lib/now.js";
import { grouped, lacksAddress, spotOf } from "./advice.js";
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

export interface Obstacle {
  /** Where it can be changed: see `goal.ts`. */
  goal: Goal;
  text: string;
}

/** What has to change before anybody can review it, each said once. */
export function obstaclesOf(
  state: PostState,
  problems: readonly Problem[],
  room: Room,
): Obstacle[] {
  const stops = grouped(problems.filter(({ level }) => level === "stop"));
  const found = stops.map(({ channelIds, message, code }): Obstacle => {
    const [first = null] = channelIds;
    const spot = code.startsWith("alt-") ? "alt" : spotOf({ code });
    // A missing title is the post's, wherever it was noticed.
    const isShared = code === "title-missing" || first === null;
    const names = () => joined(channelIds.map(room.channelName));
    return {
      goal: goalAt(first, spot),
      text: isShared
        ? message
        : problemSays({ channelId: first, message }, names),
    };
  });
  if (!lacksAddress(state)) return found;
  const text = "Give the post an address.";
  return [...found, { goal: goalAt(null, "address"), text }];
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
  return `Without that, it stays here ${room.times.whenAt(at, now)}.`;
}
