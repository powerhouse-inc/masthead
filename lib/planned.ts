/**
 * Which posts are planned, for a change of the slots or of the time zone. The
 * browser app shows with it what would move, and the API moves the same ones.
 */
import type { GlobalStateOf } from "document-model";
import {
  approvedTooLateAt,
  type ReviewRules,
} from "../document-models/post/approval.js";
import type { Post } from "../document-models/post/index.js";
import type { Publication } from "../document-models/publication/index.js";
import type { Clock, Fate, PlannedPost } from "./replan.js";

type PostState = GlobalStateOf<typeof Post>;
type PublicationState = GlobalStateOf<typeof Publication>;

export const clockOf = ({
  slots,
  timezone,
}: Pick<PublicationState, "slots" | "timezone">): Clock => ({
  slots,
  timezone: timezone ?? "UTC",
});

/**
 * The slot that passed without it, or null. A post that was approved after its
 * slot has missed it at once: the server only hasn't looked yet to say so.
 */
export function missedSlotOf(
  state: PostState,
  rules: ReviewRules,
): number | null {
  if (state.missedAt) return Date.parse(state.missedAt);
  const slotAt = state.schedule?.slotAt;
  if (state.status !== "APPROVED" || slotAt === undefined) return null;
  const isLate = approvedTooLateAt(state, rules, slotAt) !== null;
  return isLate ? Date.parse(slotAt) : null;
}

export interface Planned {
  posts: PlannedPost[];
  /** The times of all others, which nobody can move to. */
  taken: { id: string; at: number }[];
}

const ON_THEIR_WAY: readonly PostState["status"][] = [
  "PUBLISHING",
  "PUBLISHED",
];

/** The posts that have a time ahead of them, and what is taken besides. */
export function plannedIn(
  all: readonly { id: string; state: PostState }[],
  rules: ReviewRules,
  now: number,
): Planned {
  const found: Planned = { posts: [], taken: [] };
  for (const { id, state } of all) {
    const { schedule, status } = state;
    if (!schedule || status === "ARCHIVED") continue;
    const at = Date.parse(schedule.slotAt);
    const isPlanned =
      !ON_THEIR_WAY.includes(status) &&
      missedSlotOf(state, rules) === null &&
      at > now;
    if (isPlanned) {
      found.posts.push({ id, at, slotId: schedule.slotId ?? null });
    } else found.taken.push({ id, at });
  }
  return found;
}

/** A planned post as a person saw it before a change of the slots. */
export interface SeenPost {
  postId: string;
  at: Date;
  /** Where it moves along to, or null if it can't and stays. */
  to: Date | null;
}

/** Those in a slot that the change concerns. */
export const seenIn = (fates: readonly Fate[]): SeenPost[] =>
  fates
    .filter(({ stays }) => stays !== "no-slot")
    .map(({ id, from, to }) => ({
      postId: id,
      at: new Date(from),
      to: to === null ? null : new Date(to),
    }));

/** Why a post isn't as somebody saw it any more, with the post it is about. */
export interface Otherwise {
  postId: string;
  /** Goes after its title. */
  why: string;
}

/**
 * The first post that isn't as the person saw it, or that they didn't see at
 * all. `scheduleOf` gives the time that a post has now.
 */
export function otherwise(
  seen: readonly SeenPost[],
  fates: readonly Fate[],
  scheduleOf: (postId: string) => PostState["schedule"] | undefined,
): Otherwise | undefined {
  const real = seenIn(fates);
  for (const { postId, at, to } of seen) {
    const now = real.find((one) => one.postId === postId);
    if (!now || now.at.getTime() !== at.getTime()) {
      const schedule = scheduleOf(postId);
      const why = !schedule
        ? "has no time any more"
        : Date.parse(schedule.slotAt) === at.getTime()
          ? "isn’t planned like this any more"
          : "has another time since you looked";
      return { postId, why };
    }
    if (now.to?.getTime() !== to?.getTime()) {
      return { postId, why: "would end up at another time than you saw" };
    }
  }
  const other = real.find(
    ({ postId }) => !seen.some((one) => one.postId === postId),
  );
  return other && { postId: other.postId, why: "is in one of these slots now" };
}
