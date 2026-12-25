/** What needs this person now, and where the coming days have gaps. */
import {
  destinationApprovalState,
  type ReviewRules,
} from "../../../document-models/post/approval.js";
import { linkOverdue } from "../../../lib/deliveries.js";
import { can } from "../../../lib/roles.js";
import { nextFreeSlots, slotTimes } from "../../../lib/slots.js";
import type { Delivery, PostDoc, PostState, Slot } from "./newsroom.js";
import type { Room } from "./room.js";
import { awaitsReviewBy, channelTrouble, slotOf } from "./standing.js";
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
  | {
      kind: "review" | "changes" | "unfinished";
      post: PostDoc;
      at: number | null;
    }
  /** `at` is the slot that passed. */
  | { kind: "missed"; post: PostDoc; at: number }
  /** `post` is the first that needs the channel. */
  | { kind: "reconnect"; post: PostDoc; channelId: string; at: number }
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
  const add = (kind: "review" | "changes" | "unfinished") =>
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

/** Channels that can't get anything, if something is planned for them. */
function aboutChannels(posts: readonly PostDoc[], room: Room, now: number) {
  if (!can(room.me.role, "manageChannels", false)) return [];
  return room.publication.channels.flatMap(({ id: channelId }): Ranked[] => {
    if (channelTrouble(channelId, room) === null) return [];
    const first = posts
      .flatMap((post) => {
        const at = slotOf(post.state);
        const goesThere = post.state.destinations.some(
          (place) => place.channelId === channelId,
        );
        return at !== null && at > now && goesThere ? [{ post, at }] : [];
      })
      .sort((one, other) => one.at - other.at)
      .at(0);
    if (first === undefined) return [];
    const key = `reconnect ${channelId}`;
    const need: Need = { key, kind: "reconnect", channelId, ...first };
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

// ── gaps ──────────────────────────────────────────────────────────────────

export const GAP_DAYS = 14;

export interface Cell {
  at: number;
  slot: Slot | null;
  /** What goes or went out at that time. */
  post: PostDoc | null;
  isFree: boolean;
}

export interface Gap {
  at: number;
  slot: Slot;
  /** An approved post that has no slot and could go here. */
  fits: PostDoc | null;
}

export interface Gaps {
  /** One for each day from today on. */
  days: { at: number; cells: Cell[] }[];
  free: Gap[];
}

export function gapsIn(
  posts: readonly PostDoc[],
  room: Room,
  now: number,
): Gaps {
  const { times, publication } = room;
  const [first] = times.midnights(now - 2 * DAY, now + 1).slice(-1);
  const starts = times
    .midnights(first, first + (GAP_DAYS + 2) * DAY)
    .slice(0, GAP_DAYS + 1);
  const end = starts[GAP_DAYS];

  const planned = new Map<number, PostDoc>();
  for (const post of posts) {
    const at = slotOf(post.state);
    if (at !== null && at >= first && at < end) planned.set(at, post);
  }
  const { slots } = publication;
  const cells = slotTimes(
    slots,
    publication.timezone ?? "UTC",
    new Date(first),
    new Date(end),
  ).map(({ at: date, slotId }): Cell => {
    const at = date.getTime();
    const post = planned.get(at) ?? null;
    planned.delete(at);
    const slot = slots.find(({ id }) => id === slotId) ?? null;
    return { at, slot, post, isFree: post === null && at > now };
  });
  // Posts at a time of their own, as long as they are still to come.
  for (const [at, post] of planned) {
    if (at > now) cells.push({ at, slot: null, post, isFree: false });
  }
  cells.sort((one, other) => one.at - other.at);

  const spare = posts
    .filter(({ state }) => state.status === "APPROVED" && !state.schedule)
    .sort((one, other) =>
      (one.state.approvedAt ?? "").localeCompare(other.state.approvedAt ?? ""),
    );
  return {
    days: starts.slice(0, GAP_DAYS).map((at, index) => ({
      at,
      cells: cells.filter(
        (cell) => cell.at >= at && cell.at < starts[index + 1],
      ),
    })),
    free: cells.flatMap(({ at, slot, isFree }) =>
      isFree && slot ? [{ at, slot, fits: spare.shift() ?? null }] : [],
    ),
  };
}

/** The next slots that no post has. */
export function freeSlots(
  posts: readonly PostDoc[],
  { publication }: Room,
  now: number,
  count: number,
): { at: number; slot: Slot }[] {
  const { slots, timezone } = publication;
  const taken = posts.flatMap(({ state }) =>
    state.schedule ? [new Date(state.schedule.slotAt)] : [],
  );
  const from = new Date(now + 1);
  return nextFreeSlots(slots, timezone ?? "UTC", taken, from, count).flatMap(
    ({ at, slotId }) => {
      const slot = slots.find(({ id }) => id === slotId);
      return slot ? [{ at: at.getTime(), slot }] : [];
    },
  );
}
