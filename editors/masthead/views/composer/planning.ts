/** What somebody can choose for a post that is to go out. */
import type { PostDoc } from "../../lib/newsroom.js";
import { slotOf } from "../../lib/standing.js";

export type Option =
  | { is: "slot"; at: number; slotId: string }
  | { is: "time" }
  | { is: "now" }
  | { is: "none" }
  | { is: "swap"; at: number; otherId: string };

/** A name for each in the list. */
export const keyOf = (option: Option): string =>
  "at" in option ? `${option.is} ${option.at}` : option.is;

/** Whether the time of a chosen slot has come while the list was open. */
export const hasPassed = (chosen: Option | null, now: number): boolean =>
  chosen !== null && "at" in chosen && chosen.at <= now;

/**
 * Another post that goes out at the same moment. Only a slot holds no more than
 * one, so this is allowed, but nobody should do it unawares.
 */
export const alsoThen = (
  posts: readonly PostDoc[],
  post: PostDoc,
  at: number,
): PostDoc | null =>
  posts.find(
    ({ id, state }) =>
      id !== post.id &&
      /^(?:IDEA|DRAFT|IN_REVIEW|CHANGES_REQUESTED|APPROVED)$/.test(
        state.status,
      ) &&
      slotOf(state) === at,
  ) ?? null;
