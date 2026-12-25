/** What needs this person now, and what waits for others. */
import {
  destinationApprovalState,
  type ReviewRules,
} from "../../../document-models/post/approval.js";
import { linkOverdue } from "../../../lib/deliveries.js";
import { can } from "../../../lib/roles.js";
import type { Delivery, PostDoc, PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { upcoming } from "./runsheet.js";
import {
  awaitsReviewBy,
  channelTrouble,
  isApproved,
  slotOf,
} from "./standing.js";
import { DAY, HOUR } from "./time.js";

/** Something that a person has to do about a post or one of its places. */
export type Need = { key: string } & (
  | {
      kind: "unclear" | "failed" | "handoff" | "no-link" | "review-place";
      post: PostDoc;
      channelId: string;
      /** Since when. */
      at: number;
    }
  /** `reapprove`: approved, but the rules have become stricter. */
  | {
      kind: "review" | "changes" | "unfinished" | "reapprove";
      post: PostDoc;
      at: number | null;
    }
  /** `at` is the slot that passed. */
  | { kind: "missed"; post: PostDoc; at: number }
  /**
   * `post` is the first that needs the channel, `at` when. Null as long as it
   * waits for a link.
   */
  | { kind: "reconnect"; post: PostDoc; channelId: string; at: number | null }
  | { kind: "alone"; post?: undefined; at?: undefined }
);

/** An unfinished post is its writer's business from this long before its slot. */
const CLOSE = DAY;

/** The lower, the higher up. What is overdue comes first, then what is close. */
const LATE = { unclear: 0, failed: 1, "review-place": 2, handoff: 3 } as const;
const AFTER_LATE = 10;
/** Among what is still to come, a missed post is as urgent as one in 58 h. */
const MISSED = AFTER_LATE + 58;
const SOMETIME = 100_000;

interface Ranked {
  rank: number;
  need: Need;
}

const byDeadline = (at: number | null, now: number) =>
  at === null ? SOMETIME : AFTER_LATE + (at - now) / HOUR;

/** Whether this person's approval is what a changed place waits for. */
function awaitsPlace(
  state: PostState,
  delivery: Delivery,
  id: string,
  rules: ReviewRules,
) {
  if (delivery.status !== "NEEDS_APPROVAL" || !rules.reviewers.includes(id)) {
    return false;
  }
  const { blocked } = destinationApprovalState(state, delivery, rules);
  const last = delivery.reviews.findLast(({ reviewer }) => reviewer.id === id);
  return !blocked.includes(id) && last?.verdict !== "APPROVE";
}

function aboutDeliveries(post: PostDoc, room: Room, now: number): Ranked[] {
  const { state, id } = post;
  if (!can(room.me.role, "handleDelivery", false)) return [];
  const found = state.deliveries.flatMap((delivery): Ranked[] => {
    const { channelId, status } = delivery;
    const kind =
      status === "UNCLEAR"
        ? "unclear"
        : status === "FAILED"
          ? "failed"
          : status === "NEEDS_ACTION"
            ? "handoff"
            : awaitsPlace(state, delivery, room.me.id, room.rules)
              ? "review-place"
              : null;
    if (kind === null) return [];
    const at = Date.parse(delivery.at);
    const key = `${kind} ${id} ${channelId}`;
    return [{ rank: LATE[kind], need: { key, kind, post, channelId, at } }];
  });
  // The main post is out but gave no link, so what follows it is stuck.
  const main = state.destinations.find(({ role }) => role === "MAIN");
  const sent = state.deliveries.find(
    ({ channelId, status }) =>
      channelId === main?.channelId && status === "SENT",
  );
  if (sent && linkOverdue(state, room.moduleOf, new Date(now)).length > 0) {
    const { channelId } = sent;
    const at = Date.parse(sent.at);
    const key = `no-link ${id}`;
    const need: Need = { key, kind: "no-link", post, channelId, at };
    found.push({ rank: LATE.handoff, need });
  }
  return found;
}

function aboutPost(post: PostDoc, room: Room, now: number): Ranked[] {
  const { state, id } = post;
  const { me, rules } = room;
  const at = slotOf(state);
  const isMine = state.author?.id === me.id;
  const wroteIt =
    isMine || state.contributors.some((writer) => writer.id === me.id);
  const isOpen = !["PUBLISHING", "PUBLISHED", "ARCHIVED"].includes(
    state.status,
  );
  const found: Ranked[] = [];
  const add = (kind: "review" | "changes" | "unfinished" | "reapprove") =>
    found.push({
      rank: byDeadline(at, now),
      need: { key: `${kind} ${id}`, kind, post, at },
    });
  if (awaitsReviewBy(state, me.id, rules)) add("review");
  if (state.status === "CHANGES_REQUESTED" && wroteIt) add("changes");
  if (
    (state.status === "IDEA" || state.status === "DRAFT") &&
    isMine &&
    at !== null &&
    at > now &&
    at - now < CLOSE
  ) {
    add("unfinished");
  }
  if (
    state.status === "APPROVED" &&
    !isApproved(state, rules) &&
    (wroteIt || can(me.role, "editPost", false))
  ) {
    add("reapprove");
  }
  if (state.missedAt && isOpen && (isMine || can(me.role, "schedule", false))) {
    const missed = Date.parse(state.missedAt);
    const need: Need = {
      key: `missed ${id}`,
      kind: "missed",
      post,
      at: missed,
    };
    found.push({ rank: MISSED, need });
  }
  return found;
}

/**
 * Channels that can't get anything, if something is planned for them. Only an
 * admin can do something about it, but an editor has to know whom to ask.
 */
function aboutChannels(posts: readonly PostDoc[], room: Room, now: number) {
  if (!can(room.me.role, "schedule", false)) return [];
  const places = posts.flatMap((post) =>
    upcoming(post, room).map((place) => ({ post, ...place })),
  );
  const order = ({ at }: { at: number | null }) => at ?? Infinity;
  const stuck = places
    .filter(({ channelId }) => channelTrouble(channelId, room) !== null)
    // What is long past isn't planned any more, and the server says so soon.
    .filter(({ at, post }) => {
      const isPast = at !== null && at <= now;
      return !isPast || post.state.status === "PUBLISHING";
    })
    .sort((one, other) => order(one) - order(other));
  const channels = [...new Set(stuck.map(({ channelId }) => channelId))];
  return channels.flatMap((channelId): Ranked[] => {
    const first = stuck.find((place) => place.channelId === channelId);
    if (first === undefined) return [];
    const key = `reconnect ${channelId}`;
    const need: Need = { key, kind: "reconnect", ...first };
    return [{ rank: byDeadline(first.at, now), need }];
  });
}

/** Whoever works alone can't approve anything, unless they allow it. */
function aboutBeingAlone({ me, publication }: Room): Ranked[] {
  const { members, allowSelfApproval } = publication;
  if (members.length !== 1 || allowSelfApproval) return [];
  if (!can(me.role, "manageSettings", false)) return [];
  return [{ rank: SOMETIME, need: { key: "alone", kind: "alone" } }];
}

export const needsOf = (
  posts: readonly PostDoc[],
  room: Room,
  now: number,
): Need[] =>
  [
    ...posts.flatMap((post) => [
      ...aboutDeliveries(post, room, now),
      ...aboutPost(post, room, now),
    ]),
    ...aboutChannels(posts, room, now),
    ...aboutBeingAlone(room),
  ]
    .sort((one, other) => one.rank - other.rank)
    .map(({ need }) => need);

/** Posts that somebody else has to read, the most urgent first. */
export const othersWait = (posts: readonly PostDoc[], room: Room): PostDoc[] =>
  posts
    .filter(
      ({ state }) =>
        state.status === "IN_REVIEW" &&
        !awaitsReviewBy(state, room.me.id, room.rules),
    )
    .sort(
      (one, other) =>
        (slotOf(one.state) ?? Infinity) - (slotOf(other.state) ?? Infinity),
    );
