/** Where a post stands: who has to read it, what holds it up, how it looks. */
import {
  approvedTooLateAt,
  standingApprovals,
  type ReviewRules,
} from "../../../document-models/post/approval.js";
import { approvalState, reviewsOfText } from "./of-state.js";
import { can } from "../../../lib/roles.js";
import type { PostDoc, PostState, PublicationState } from "./newsroom.js";
import {
  placeTrouble,
  refusalTrouble,
  stuckPlaces,
  whyRefused,
} from "./places.js";
import type { Room } from "./room.js";
import { DAY, joined } from "./time.js";
import { awaitsReviewBy, noWay, waitsFor } from "./waiting.js";

export const titleOf = ({ state }: Pick<PostDoc, "state">): string =>
  state.title.trim() || "Untitled post";

/** For a sentence that has to say which post it is about. */
export const quoted = (post: Pick<PostDoc, "state">) => `“${titleOf(post)}”`;

export const rulesOf = (publication: PublicationState): ReviewRules => ({
  requiredApprovals: publication.requiredApprovals,
  allowSelfApproval: publication.allowSelfApproval,
  reviewers: publication.members
    .filter(({ role }) => can(role, "review", false))
    .map(({ id }) => id),
});

/** When the post goes out, if it has a slot. */
export const slotOf = ({ schedule }: PostState): number | null =>
  schedule ? Date.parse(schedule.slotAt) : null;

// ── approval ──────────────────────────────────────────────────────────────

/** Whether it is approved under the rules as they are today. */
export const isApproved = (state: PostState, rules: ReviewRules): boolean =>
  state.status === "APPROVED" && approvalState(state, rules).approved;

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

/** The ids of those whose approvals the post has. */
export function approversOf(state: PostState): string[] {
  const direct = standingApprovals(reviewsOfText(state)).map(
    ({ reviewer }) => reviewer.id,
  );
  const earlier = state.contributors.flatMap(({ approvedBy }) => approvedBy);
  return [...new Set([...direct, ...earlier])];
}

/** Whether all of it goes out by itself. Only then is it black. */
export const goesOut = (state: PostState, room: Room): boolean =>
  isApproved(state, room.rules) &&
  whyRefused(state, room) === null &&
  missedSlotOf(state, room.rules) === null &&
  stuckPlaces(state, room).length === 0;

// ── in a few words ────────────────────────────────────────────────────────

export const STATUS_NAMES: Record<PostState["status"], string> = {
  IDEA: "Idea",
  DRAFT: "Draft",
  IN_REVIEW: "In review",
  CHANGES_REQUESTED: "Changes asked for",
  APPROVED: "Approved",
  PUBLISHING: "Going out",
  PUBLISHED: "Published",
  ARCHIVED: "Archived",
};

export interface Standing {
  text: string;
  /** A person has to do something. */
  urgent: boolean;
}

const DELIVERY_TROUBLE = [
  ["NEEDS_ACTION", "Waits for a link"],
  ["UNCLEAR", "Check a channel"],
  ["FAILED", "One place failed"],
  ["NEEDS_APPROVAL", "A change needs approval"],
] as const;

/** The shortest true sentence about where the post stands. */
export function standing(state: PostState, room: Room): Standing {
  const urgent = (text: string): Standing => ({ text, urgent: true });
  const calm = (text: string): Standing => ({ text, urgent: false });
  const first = stuckPlaces(state, room).at(0);
  const stuck =
    refusalTrouble(state, room) ??
    (first === undefined ? null : placeTrouble(state, first, room));
  if (state.status === "PUBLISHING") {
    const trouble = DELIVERY_TROUBLE.find(([status]) =>
      state.deliveries.some((delivery) => delivery.status === status),
    );
    if (trouble) return urgent(trouble[1]);
    return stuck ? urgent(stuck) : calm(STATUS_NAMES.PUBLISHING);
  }
  if (state.status === "PUBLISHED" || state.status === "ARCHIVED") {
    return calm(STATUS_NAMES[state.status]);
  }
  if (missedSlotOf(state, room.rules) !== null) {
    return urgent("Missed its slot");
  }
  if (state.status === "CHANGES_REQUESTED") {
    return urgent(STATUS_NAMES.CHANGES_REQUESTED);
  }
  if (state.status === "IN_REVIEW") {
    if (awaitsReviewBy(state, room.me.id, room.rules)) {
      return urgent("Needs your approval");
    }
    const who = waitsFor(state, room);
    return who === null
      ? urgent("Too few people can approve it")
      : calm(`Waits for ${who}`);
  }
  if (state.status === "APPROVED") {
    if (!isApproved(state, room.rules)) return urgent("Review it again");
    if (stuck) return urgent(stuck);
  }
  return calm(STATUS_NAMES[state.status]);
}

/** Who has approved it, or who still has to do something. */
export function turnOf(state: PostState, room: Room): string {
  if (isApproved(state, room.rules)) {
    return `Approved by ${joined(approversOf(state).map(room.shortName))}.`;
  }
  const stands = standing(state, room).text;
  if (state.status !== "IN_REVIEW") return `Not approved yet. ${stands}.`;
  const who = waitsFor(state, room);
  return `Not approved yet. ${who === null ? noWay(state, room) : `It waits for ${who}.`}`;
}

// ── its look ──────────────────────────────────────────────────────────────

export interface Look {
  /**
   * Black goes out by itself, and blue isn't approved. `held` is approved and
   * stays here all the same. What is out is calm.
   */
  tone: "ink" | "pencil" | "held" | "out";
  /** Its outline is red: a person is needed. */
  red: boolean;
  /** Not approved, and less than a day left. */
  soon: boolean;
  idea: boolean;
}

export function look(state: PostState, room: Room, now: number): Look {
  const { status } = state;
  const isStuck =
    whyRefused(state, room) !== null || stuckPlaces(state, room).length > 0;
  const plain = { red: false, soon: false, idea: false };
  if (status === "PUBLISHED" || status === "ARCHIVED") {
    return { ...plain, tone: "out" };
  }
  if (status === "PUBLISHING") {
    const needsSomebody = DELIVERY_TROUBLE.some(([trouble]) =>
      state.deliveries.some((delivery) => delivery.status === trouble),
    );
    return { ...plain, tone: "out", red: needsSomebody || isStuck };
  }
  const approved = isApproved(state, room.rules);
  if (missedSlotOf(state, room.rules) !== null) {
    return { ...plain, tone: approved ? "held" : "pencil", red: true };
  }
  if (approved)
    return { ...plain, tone: isStuck ? "held" : "ink", red: isStuck };
  const at = slotOf(state);
  return {
    tone: "pencil",
    red: status === "CHANGES_REQUESTED",
    soon: at !== null && at > now && at - now < DAY,
    idea: status === "IDEA",
  };
}
