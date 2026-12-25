/** Where a post stands: who has to read it, what holds it up, how it looks. */
import {
  approvalState,
  approvedTooLateAt,
  reviewsOfText,
  standingApprovals,
  type ReviewRules,
} from "../../../document-models/post/approval.js";
import { blocking, problems } from "../../../lib/compose.js";
import { waitsForLink } from "../../../lib/deliveries.js";
import { can } from "../../../lib/roles.js";
import type {
  Destination,
  PostDoc,
  PostState,
  PublicationState,
} from "./newsroom.js";
import type { Room } from "./room.js";
import { DAY, joined } from "./time.js";
import { awaitsReviewBy, waitsFor } from "./waiting.js";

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

// ── whether its places can get it ─────────────────────────────────────────

const FINE = { enabled: true, connected: true };
const found = new WeakMap<Room, WeakMap<PostState, Map<string, string>>>();

/**
 * What stands in the way of an approved text itself, by place. Somebody may
 * have changed it after it was submitted, and `problems` was asked only then.
 */
function textTroubles(state: PostState, room: Room): Map<string, string> {
  if (state.status !== "APPROVED") return new Map();
  const known =
    found.get(room) ?? new WeakMap<PostState, Map<string, string>>();
  found.set(room, known);
  const before = known.get(state);
  if (before) return before;
  const troubles = new Map<string, string>();
  for (const { channelId, code, message } of blocking(
    problems(state, room.moduleOf, () => FINE),
  )) {
    // A channel that is gone has a sentence of its own.
    if (channelId === null || code === "channel-gone") continue;
    if (!troubles.has(channelId)) troubles.set(channelId, message);
  }
  known.set(state, troubles);
  return troubles;
}

/** Why the place can't take an approved text, or null if it can. */
export function whyUnfit(
  state: PostState,
  channelId: string,
  room: Room,
): string | null {
  const trouble = textTroubles(state, room).get(channelId);
  if (trouble === undefined) return null;
  return `${room.channelName(channelId)} can’t get it like this. ${trouble}`;
}

/** The places that are still to come and can't get anything as things are. */
export function stuckPlaces(state: PostState, room: Room): string[] {
  const { status, deliveries } = state;
  if (status === "PUBLISHED" || status === "ARCHIVED") return [];
  return placesOf(state)
    .map(({ channelId }) => channelId)
    .filter((channelId) => {
      if (placeTrouble(state, channelId, room) === null) return false;
      if (status !== "PUBLISHING") return true;
      const delivery = deliveries.find((one) => one.channelId === channelId);
      return delivery?.status === "WAITING" || delivery?.status === "QUEUED";
    });
}

/** What to do so that the place can get the post, or null if it can. */
export const placeTrouble = (
  state: PostState,
  channelId: string,
  room: Room,
): string | null =>
  channelTrouble(channelId, room) ??
  (whyUnfit(state, channelId, room) !== null
    ? `Change the text for ${room.channelName(channelId)}`
    : null);

/** Whether all of it goes out by itself. Only then is it black. */
export const goesOut = (state: PostState, room: Room): boolean =>
  isApproved(state, room.rules) &&
  state.destinations.length > 0 &&
  missedSlotOf(state, room.rules) === null &&
  stuckPlaces(state, room).length === 0;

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

/** Why the place can't get the post, as a whole sentence. */
export function whyStuck(
  state: PostState,
  channelId: string,
  room: Room,
): string | null {
  if (channelTrouble(channelId, room) === null) {
    return whyUnfit(state, channelId, room);
  }
  const channel = room.channel(channelId);
  if (!channel) return "One of its places is gone.";
  const until = !channel.enabled
    ? "it is switched on"
    : channel.connectionState === "NEEDS_RECONNECT"
      ? "somebody signs in there again"
      : "it is connected";
  return `${channel.name} gets nothing until ${until}.`;
}

/** Its name in the middle of a sentence. */
export const inSentence = (channelId: string, room: Room): string => {
  const name = room.channelName(channelId);
  return name === "Blog" ? "the blog" : name;
};

/**
 * The places that get nothing as things are, by themselves or because they wait
 * for the link of a main place that gets nothing.
 */
export function heldPlaces(state: PostState, room: Room): string[] {
  const stuck = stuckPlaces(state, room);
  const main = state.destinations.find(({ role }) => role === "MAIN");
  if (!main || !stuck.includes(main.channelId)) return stuck;
  const waiting = placesOf(state)
    .filter((place) => waitsForLink(place, room.moduleOf))
    .map(({ channelId }) => channelId)
    .filter((channelId) => !stuck.includes(channelId));
  return [...stuck, ...waiting];
}

/** Why those get nothing, in sentences. */
export function whyHeld(state: PostState, room: Room): string[] {
  const stuck = stuckPlaces(state, room);
  const waiting = heldPlaces(state, room)
    .filter((channelId) => !stuck.includes(channelId))
    .map(room.channelName);
  const main = state.destinations.find(({ role }) => role === "MAIN");
  return [
    ...stuck.flatMap((channelId) => whyStuck(state, channelId, room) ?? []),
    ...(main && waiting.length > 0
      ? [
          `${joined(waiting)} ${waiting.length > 1 ? "wait" : "waits"} for the link from ${inSentence(main.channelId, room)}.`,
        ]
      : []),
  ];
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
  const stuck = first === undefined ? null : placeTrouble(state, first, room);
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
    if (state.destinations.length === 0) {
      return urgent("Choose where it goes");
    }
    if (stuck) return urgent(stuck);
  }
  return calm(STATUS_NAMES[state.status]);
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
    state.destinations.length === 0 || stuckPlaces(state, room).length > 0;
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
