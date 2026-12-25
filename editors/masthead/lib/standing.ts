/** Where a post stands: who has to read it, what holds it up, how it looks. */
import {
  approvalState,
  reviewsOfText,
  standingApprovals,
  type ReviewRules,
} from "../../../document-models/post/approval.js";
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { waitsForLink } from "../../../lib/deliveries.js";
import { can } from "../../../lib/roles.js";
import type {
  Destination,
  PostDoc,
  PostState,
  PublicationState,
} from "./newsroom.js";
import type { Room } from "./room.js";
import { capital, DAY, joined, MINUTE } from "./time.js";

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

/** Whether it goes out by itself, under the rules as they are today. */
export const isApproved = (state: PostState, rules: ReviewRules): boolean =>
  state.status === "APPROVED" && approvalState(state, rules).approved;

/** Whether this person's approval is one of those that the post still needs. */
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

/** What keeps this channel from getting anything, or null. */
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
  if (state.status === "PUBLISHING") {
    const trouble = DELIVERY_TROUBLE.find(([status]) =>
      state.deliveries.some((delivery) => delivery.status === status),
    );
    return trouble ? urgent(trouble[1]) : calm(STATUS_NAMES.PUBLISHING);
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
    const names = reviewersLeft(state, room.rules).map(room.shortName);
    if (names.length === 0) return urgent("Nobody can approve it");
    return calm(`Waits for ${oneOf(names, room.rules.requiredApprovals)}`);
  }
  if (state.status === "APPROVED") {
    if (!isApproved(state, room.rules)) return urgent("Needs approval again");
    for (const { channelId } of state.destinations) {
      const trouble = channelTrouble(channelId, room);
      if (trouble) return urgent(trouble);
    }
  }
  return calm(STATUS_NAMES[state.status]);
}

const OR = new Intl.ListFormat("en-GB", { type: "disjunction" });

/** `Noor or Dario` when one of them is enough. */
const oneOf = (names: string[], needed: number) =>
  names.length > needed ? OR.format(names) : joined(names);

// ── its look ──────────────────────────────────────────────────────────────

export interface Look {
  /** Black goes out by itself, blue doesn't, and what is out is calm. */
  tone: "ink" | "pencil" | "missed" | "out";
  /** Its outline is red: a person is needed. */
  red: boolean;
  /** Not approved, and less than a day left. */
  soon: boolean;
  idea: boolean;
}

export function look(state: PostState, rules: ReviewRules, now: number): Look {
  const { status } = state;
  const plain = { red: false, soon: false, idea: false };
  if (status === "PUBLISHED" || status === "ARCHIVED") {
    return { ...plain, tone: "out" };
  }
  if (status === "PUBLISHING") {
    const red = DELIVERY_TROUBLE.some(([trouble]) =>
      state.deliveries.some((delivery) => delivery.status === trouble),
    );
    return { ...plain, tone: "out", red };
  }
  if (state.missedAt) {
    const tone = isApproved(state, rules) ? "missed" : "pencil";
    return { ...plain, tone, red: true };
  }
  if (isApproved(state, rules)) return { ...plain, tone: "ink" };
  const at = slotOf(state);
  return {
    tone: "pencil",
    red: status === "CHANGES_REQUESTED",
    soon: at !== null && at > now && at - now < DAY,
    idea: status === "IDEA",
  };
}

// ── where it goes ─────────────────────────────────────────────────────────

/** Where the post goes and when, for the moment it is planned for. */
export function routeOf(state: PostState, at: number, room: Room): string {
  const { clock } = room.times;
  const names = (places: Destination[]) =>
    joined(places.map(({ channelId }) => room.channelName(channelId)));
  if (state.destinations.length === 0) {
    return "Nobody has chosen where it goes yet.";
  }
  const main = state.destinations.find(({ role }) => role === "MAIN");
  const byHand =
    main && room.moduleOf(main.channelId)?.delivery.kind === "handoff";
  const others = state.destinations.filter((place) => place !== main);
  const later = (place: Destination) =>
    byHand && waitsForLink(place, room.moduleOf) ? null : place.delayMinutes;

  /** Those that go at the same time, the earliest first and the unknown last. */
  const groups = [...new Set(others.map(later))]
    .sort((one, other) => (one ?? Infinity) - (other ?? Infinity))
    .map((delay) => ({
      delay,
      places: others.filter((place) => later(place) === delay),
    }));
  if (!main) {
    const [first, ...rest] = groups;
    const start = clock(at + (first.delay ?? 0) * MINUTE);
    const more = rest.map(
      ({ delay, places }) =>
        `to ${names(places)} at ${clock(at + (delay ?? 0) * MINUTE)}`,
    );
    return `Goes out at ${start} to ${joined([names(first.places), ...more])}.`;
  }
  const follow = groups.map(({ delay, places }, index) => {
    const verb = places.length > 1 ? "follow " : "follows ";
    const when =
      delay === null
        ? "once the link is here"
        : delay === 0
          ? "at once"
          : `at ${clock(at + delay * MINUTE)}`;
    return `${names(places)} ${index === 0 ? verb : ""}${when}`;
  });
  const rest = follow.length > 0 ? ` ${capital(joined(follow))}.` : "";
  const name = room.channelName(main.channelId);
  if (byHand) return `At ${clock(at)} someone publishes it on ${name}.${rest}`;
  const place = name === "Blog" ? "the blog" : name;
  return `Goes out at ${clock(at)} on ${place}.${rest}`;
}
