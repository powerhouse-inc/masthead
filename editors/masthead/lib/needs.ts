/**
 * What needs this person now, and what waits for others: only what they can do
 * something about counts as theirs.
 */
import { can } from "../../../lib/roles.js";
import type { PostDoc, PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { strandedPlaces, upcoming } from "./runsheet.js";
import { channelTrouble, whyRefused, whyUnfit } from "./places.js";
import { isApproved, missedSlotOf, slotOf } from "./standing.js";
import { DAY, HOUR } from "./time.js";
import { awaitsPlace, awaitsReviewBy, noWay } from "./waiting.js";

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
  /**
   * Approved, but this place can't take its text as it is, or none can if
   * `channelId` is null.
   */
  | {
      kind: "unfit";
      post: PostDoc;
      channelId: string | null;
      at: number | null;
    }
  /** Not enough people can approve it: the post, or one place of it. */
  | { kind: "no-way"; post: PostDoc; channelId?: string; at: number | null }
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

/**
 * Those members who can go on with it: whoever wrote it, or else every editor,
 * since a writer may have left or may only change posts of their own now.
 */
function writersOf({ author, contributors }: PostState, room: Room): string[] {
  const { members } = room.publication;
  const mayEdit = members.filter(({ id, role }) =>
    can(role, "editPost", author?.id === id),
  );
  const wroteIt = mayEdit.filter(
    ({ id }) =>
      author?.id === id || contributors.some((writer) => writer.id === id),
  );
  return (wroteIt.length > 0 ? wroteIt : mayEdit).map(({ id }) => id);
}

/** Whether it is up to this person that nobody can approve something. */
function dealsWithNoWay(state: PostState, room: Room): boolean {
  // They are told once for all posts.
  if (isAlone(room)) return false;
  const mayFix = can(room.me.role, "manageMembers", false);
  return mayFix || writersOf(state, room).includes(room.me.id);
}

function aboutDeliveries(post: PostDoc, room: Room, now: number): Ranked[] {
  const { state, id } = post;
  const mayHandle = can(room.me.role, "handleDelivery", false);
  const found = state.deliveries.flatMap((delivery): Ranked[] => {
    const { channelId, status } = delivery;
    const at = Date.parse(delivery.at);
    if (
      status === "NEEDS_APPROVAL" &&
      noWay(state, room, channelId) !== null &&
      dealsWithNoWay(state, room)
    ) {
      const key = `no-way ${id} ${channelId}`;
      const need: Need = { key, kind: "no-way", post, channelId, at };
      return [{ rank: LATE["review-place"], need }];
    }
    if (!mayHandle) return [];
    const kind =
      status === "UNCLEAR"
        ? "unclear"
        : status === "FAILED"
          ? "failed"
          : status === "NEEDS_ACTION"
            ? "handoff"
            : awaitsPlace(state, channelId, room.me.id, room.rules)
              ? "review-place"
              : null;
    if (kind === null) return [];
    const key = `${kind} ${id} ${channelId}`;
    return [{ rank: LATE[kind], need: { key, kind, post, channelId, at } }];
  });
  if (!mayHandle) return found;
  const main = state.destinations.find(({ role }) => role === "MAIN");
  const sent = state.deliveries.find(
    ({ channelId }) => channelId === main?.channelId,
  );
  if (sent && strandedPlaces(state, room, now).length > 0) {
    const { channelId } = sent;
    const at = Date.parse(sent.at);
    const key = `no-link ${id}`;
    const need: Need = { key, kind: "no-link", post, channelId, at };
    found.push({ rank: LATE.handoff, need });
  }
  return found;
}

/** What an approved post lacks, or which of its places can't take it. */
function aboutTexts(post: PostDoc, room: Room, now: number): Ranked[] {
  const { state, id } = post;
  const unfit = state.destinations
    .map(({ channelId }) => channelId)
    .filter((channelId) => whyUnfit(state, channelId, room) !== null);
  const tell = (key: string, channelId: string | null, at: number | null) => ({
    rank: byDeadline(at, now),
    need: { key: `unfit ${key}`, kind: "unfit", post, channelId, at } as const,
  });
  if (state.status === "PUBLISHING") {
    const times = upcoming(post, room);
    // Those get nothing, whatever their text. `no-link` tells of them.
    const stranded = strandedPlaces(state, room, now);
    return unfit
      .filter((channelId) => !stranded.includes(channelId))
      .map((channelId) => {
        const place = times.find((one) => one.channelId === channelId);
        return tell(`${id} ${channelId}`, channelId, place?.at ?? null);
      });
  }
  if (!isApproved(state, room.rules)) return [];
  if (whyRefused(state, room) !== null) return [tell(id, null, slotOf(state))];
  return unfit
    .slice(0, 1)
    .map((channelId) => tell(id, channelId, slotOf(state)));
}

function aboutPost(post: PostDoc, room: Room, now: number): Ranked[] {
  const { state, id } = post;
  const { me, rules } = room;
  const at = slotOf(state);
  const isMine = state.author?.id === me.id;
  const goesOn = writersOf(state, room).includes(me.id);
  const hasAuthor = room.publication.members.some(
    ({ id: member }) => member === state.author?.id,
  );
  const isOpen = !["PUBLISHING", "PUBLISHED", "ARCHIVED"].includes(
    state.status,
  );
  const found: Ranked[] = [];
  const add = (
    kind: "review" | "no-way" | "changes" | "unfinished" | "reapprove",
  ) =>
    found.push({
      rank: byDeadline(at, now),
      need: { key: `${kind} ${id}`, kind, post, at },
    });
  if (awaitsReviewBy(state, me.id, rules)) add("review");
  if (
    state.status === "IN_REVIEW" &&
    noWay(state, room) !== null &&
    dealsWithNoWay(state, room)
  ) {
    add("no-way");
  }
  if (state.status === "CHANGES_REQUESTED" && goesOn) add("changes");
  if (
    (state.status === "IDEA" || state.status === "DRAFT") &&
    (hasAuthor ? isMine : goesOn) &&
    at !== null &&
    at > now &&
    at - now < CLOSE
  ) {
    add("unfinished");
  }
  if (
    state.status === "APPROVED" &&
    !isApproved(state, rules) &&
    can(me.role, "submitPost", isMine)
  ) {
    add("reapprove");
  }
  // Once it is on its way, its text is locked, and editors can leave it out.
  const mayLeaveOut =
    state.status === "PUBLISHING" && can(me.role, "handleDelivery", false);
  if (goesOn || mayLeaveOut) found.push(...aboutTexts(post, room, now));
  const missed = missedSlotOf(state, rules);
  if (
    missed !== null &&
    isOpen &&
    (isMine || can(me.role, "schedule", false))
  ) {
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
 * admin can do something about it, and an editor has to know whom to ask.
 */
function aboutChannels(posts: readonly PostDoc[], room: Room, now: number) {
  if (!can(room.me.role, "schedule", false)) return [];
  const places = posts.flatMap((post) =>
    upcoming(post, room).map((place) => ({ post, ...place })),
  );
  const order = ({ at }: { at: number | null }) => at ?? Infinity;
  const stuck = places
    .filter(({ channelId }) => channelTrouble(channelId, room) !== null)
    // Nothing of a post goes out if it isn't approved by its slot.
    .filter(({ post: { state } }) => {
      const isPast = (slotOf(state) ?? now) <= now;
      return (
        !isPast ||
        state.status === "PUBLISHING" ||
        isApproved(state, room.rules)
      );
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
const isAlone = ({ me, publication }: Room): boolean =>
  publication.members.length === 1 &&
  !publication.allowSelfApproval &&
  can(me.role, "manageSettings", false);

function aboutBeingAlone(room: Room): Ranked[] {
  if (!isAlone(room)) return [];
  return [{ rank: SOMETIME, need: { key: "alone", kind: "alone" } }];
}

/** Whether this person can do it, and not only somebody else. */
function isTheirs({ kind, post }: Need, { me: { role } }: Room): boolean {
  switch (kind) {
    case "missed":
      return can(role, "schedule", false);
    case "reconnect":
      return can(role, "manageChannels", false);
    case "no-way":
      return can(role, "manageMembers", false);
    case "unfit":
      // Its text is locked by then, and all that is left is to leave it out.
      return (
        post.state.status !== "PUBLISHING" || can(role, "handleDelivery", false)
      );
    default:
      return true;
  }
}

/** What this person can deal with, the most urgent first. */
export const needsOf = (
  posts: readonly PostDoc[],
  room: Room,
  now: number,
): Need[] => allNeeds(posts, room, now).filter((need) => isTheirs(need, room));

/** What holds up their posts, and only somebody else can do something about. */
export const asksOf = (
  posts: readonly PostDoc[],
  room: Room,
  now: number,
): Need[] => allNeeds(posts, room, now).filter((need) => !isTheirs(need, room));

const allNeeds = (posts: readonly PostDoc[], room: Room, now: number): Need[] =>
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
