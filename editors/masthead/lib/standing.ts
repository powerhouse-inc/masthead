/** Where a post stands: who has to read it, what holds it up, how it looks. */
import {
  approvalState,
  reviewsOfText,
  standingApprovals,
  type ReviewRules,
} from "../../../document-models/post/approval.js";
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { can } from "../../../lib/roles.js";
import type {
  Destination,
  PostDoc,
  PostState,
  PublicationState,
} from "./newsroom.js";
import type { Room } from "./room.js";
import { DAY, joined } from "./time.js";

export const titleOf = ({ state }: Pick<PostDoc, "state">): string =>
  state.title.trim() || "Untitled post";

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

/** Its places as people think of them: the main one, then by when they follow. */
export const placesOf = ({ destinations }: PostState): Destination[] =>
  destinations.toSorted(
    (one, other) =>
      Number(other.role === "MAIN") - Number(one.role === "MAIN") ||
      one.delayMinutes - other.delayMinutes,
  );

// ── approval ──────────────────────────────────────────────────────────────

/** Whether it is approved under the rules as they are today. */
export const isApproved = (state: PostState, rules: ReviewRules): boolean =>
  state.status === "APPROVED" && approvalState(state, rules).approved;

/** Whether the post waits for this person's approval, or for theirs among others. */
export function awaitsReviewBy(
  state: PostState,
  id: string,
  rules: ReviewRules,
): boolean {
  if (state.status !== "IN_REVIEW" || !rules.reviewers.includes(id)) {
    return false;
  }
  const now = approvalState(state, rules);
  if (now.blocked.includes(id)) return false;
  // Once their request was answered, only they can take it back.
  if (now.changesRequestedBy.includes(id)) return true;
  // All words are covered, so either such a request is all that is missing, or
  // anybody who reviews can confirm it.
  if (now.missing === 0) return now.changesRequestedBy.length === 0;
  const approval = {
    id: "",
    reviewer: { id },
    verdict: "APPROVE" as const,
    comment: null,
    contentHash: fingerprint(state),
    contentRevision: state.contentRevision,
    at: "",
  };
  const reviews = [...state.reviews, approval];
  // Each writer's words need approvals of their own.
  return state.contributors.some((writer) => {
    const one = { ...state, contributors: [writer] };
    const { missing } = approvalState(one, rules);
    return approvalState({ ...one, reviews }, rules).missing < missing;
  });
}

export const reviewersLeft = (state: PostState, rules: ReviewRules) =>
  rules.reviewers.filter((id) => awaitsReviewBy(state, id, rules));

/** The ids of those whose approvals the post has. */
export function approversOf(state: PostState): string[] {
  const direct = standingApprovals(reviewsOfText(state)).map(
    ({ reviewer }) => reviewer.id,
  );
  const earlier = state.contributors.flatMap(({ approvedBy }) => approvedBy);
  return [...new Set([...direct, ...earlier])];
}

// ── whether its places can get it ─────────────────────────────────────────

/** The places that are still to come and can't get anything as things are. */
export function stuckPlaces(state: PostState, room: Room): string[] {
  const { status, deliveries } = state;
  if (status === "PUBLISHED" || status === "ARCHIVED") return [];
  return placesOf(state)
    .map(({ channelId }) => channelId)
    .filter((channelId) => {
      if (channelTrouble(channelId, room) === null) return false;
      if (status !== "PUBLISHING") return true;
      const delivery = deliveries.find((one) => one.channelId === channelId);
      return delivery?.status === "WAITING" || delivery?.status === "QUEUED";
    });
}

/** Whether all of it goes out by itself. Only then is it black. */
export const goesOut = (state: PostState, room: Room): boolean =>
  isApproved(state, room.rules) && stuckPlaces(state, room).length === 0;

/** What to do so that the channel can get something, or null if it can. */
export function channelTrouble(channelId: string, room: Room): string | null {
  const channel = room.channel(channelId);
  if (!channel) return "A place is gone";
  if (!channel.enabled) return `${channel.name} is switched off`;
  if (channel.connectionState === "NEEDS_RECONNECT") {
    return `Sign in to ${channel.name}`;
  }
  if (channel.connectionState === "DISCONNECTED") {
    return `Connect ${channel.name}`;
  }
  return null;
}

/** The same as a whole sentence. */
export function whyStuck(channelId: string, room: Room): string | null {
  if (channelTrouble(channelId, room) === null) return null;
  const channel = room.channel(channelId);
  if (!channel) return "One of its places is gone.";
  const until = !channel.enabled
    ? "it is switched on"
    : channel.connectionState === "NEEDS_RECONNECT"
      ? "somebody signs in there again"
      : "it is connected";
  return `${channel.name} gets nothing until ${until}.`;
}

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
  const stuck = first === undefined ? null : channelTrouble(first, room);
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
  if (state.missedAt) return urgent("Missed its slot");
  if (state.status === "CHANGES_REQUESTED") {
    return urgent(STATUS_NAMES.CHANGES_REQUESTED);
  }
  if (state.status === "IN_REVIEW") {
    if (awaitsReviewBy(state, room.me.id, room.rules)) {
      return urgent("Needs your approval");
    }
    return waitsFor(state, room);
  }
  if (state.status === "APPROVED") {
    if (!isApproved(state, room.rules)) return urgent("Review it again");
    if (stuck) return urgent(stuck);
  }
  return calm(STATUS_NAMES[state.status]);
}

const OR = new Intl.ListFormat("en-GB", { type: "disjunction" });
const COUNTS = ["", "one", "two", "three", "four", "five"];

/** Whose approval a post in review waits for. */
function waitsFor(state: PostState, { rules, shortName }: Room): Standing {
  const { changesRequestedBy, missing } = approvalState(state, rules);
  if (changesRequestedBy.length > 0) {
    const names = joined(changesRequestedBy.map(shortName));
    return { text: `Waits for ${names}`, urgent: false };
  }
  const names = reviewersLeft(state, rules).map(shortName);
  const needed = Math.max(1, missing);
  if (names.length < needed) {
    const text = names.length === 0 ? "No reviewer" : "Too few reviewers";
    return { text, urgent: true };
  }
  const who =
    names.length === needed
      ? joined(names)
      : needed === 1
        ? OR.format(names)
        : `${COUNTS[needed] ?? needed} of ${joined(names)}`;
  return { text: `Waits for ${who}`, urgent: false };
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
  const isStuck = stuckPlaces(state, room).length > 0;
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
  if (state.missedAt) {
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
