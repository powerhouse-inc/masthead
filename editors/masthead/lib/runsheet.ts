/** What leaves next, and when: planned posts, and teasers of posts that are out. */
import {
  linkOverdue,
  releasable,
  waitsForLink,
} from "../../../lib/deliveries.js";
import type { PostDoc, PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { placesOf, stuckPlaces } from "./places.js";
import { isApproved, missedSlotOf, slotOf } from "./standing.js";
import { HOUR, MINUTE } from "./time.js";

export interface RunItem {
  /** Stays the same as long as the thing does. */
  key: string;
  post: PostDoc;
  at: number;
  /** A whole post, or teasers and other places of one that is out already. */
  kind: "post" | "teaser";
  /** What leaves at that time. */
  channels: string[];
  isApproved: boolean;
  /** Those of its channels that can't get anything as things are. */
  stuck: string[];
  /** Goes out by itself, all of it, without anybody. */
  isSure: boolean;
  /** When the places that follow get theirs, each time once. */
  later: number[];
}

const PLANNED = new Set<PostState["status"]>([
  "IDEA",
  "DRAFT",
  "IN_REVIEW",
  "CHANGES_REQUESTED",
  "APPROVED",
]);

export interface Upcoming {
  channelId: string;
  /** Null as long as nobody knows, because it waits for a link. */
  at: number | null;
}

/** Later than anything that could be planned. */
const EVER = new Date(8.64e15);

/**
 * The places that wait for a main post that can't help them any more: it was
 * left out or taken off the blog, or has been out for a day without a link.
 */
export function strandedPlaces(
  state: PostState,
  room: Room,
  now: number,
): string[] {
  const main = state.destinations.find(({ role }) => role === "MAIN");
  const sent = state.deliveries.find(
    ({ channelId }) => channelId === main?.channelId,
  );
  if (state.status !== "PUBLISHING" || !main || !sent) return [];
  if (sent.status !== "SENT" && sent.status !== "SKIPPED") return [];
  if (state.offBlogAt === null || main.channelId !== "blog") {
    return linkOverdue(state, room.moduleOf, new Date(now));
  }
  const ever = releasable(state, room.moduleOf, EVER);
  return state.deliveries
    .filter(({ status }) => status === "WAITING" || status === "QUEUED")
    .map(({ channelId }) => channelId)
    .filter((channelId) => !ever.includes(channelId));
}

/** Every place that is still to get the post, and when. */
export function upcoming(
  { state }: Pick<PostDoc, "state">,
  room: Room,
): Upcoming[] {
  const slot = slotOf(state);
  const places = placesOf(state);
  const main = places.find(({ role }) => role === "MAIN");
  if (PLANNED.has(state.status)) {
    if (slot === null || missedSlotOf(state, room.rules) !== null) return [];
    const byHand =
      main && room.moduleOf(main.channelId)?.delivery.kind === "handoff";
    return places.map((place) => ({
      channelId: place.channelId,
      at:
        byHand && waitsForLink(place, room.moduleOf)
          ? null
          : slot + place.delayMinutes * MINUTE,
    }));
  }
  if (state.status !== "PUBLISHING" || !state.publishingStartedAt) return [];
  const started = Date.parse(state.publishingStartedAt);
  const deliveryOf = (id: string | undefined) =>
    state.deliveries.find(({ channelId }) => channelId === id);
  const sent = deliveryOf(main?.channelId);
  const linkedAt =
    sent?.status === "SENT" && sent.url ? Date.parse(sent.at) : null;
  const ever = releasable(state, room.moduleOf, EVER);
  return places.flatMap((place): Upcoming[] => {
    const { channelId, delayMinutes } = place;
    const delivery = deliveryOf(channelId);
    const waits =
      delivery?.status === "WAITING" || delivery?.status === "QUEUED";
    if (!waits || !delivery.approved) return [];
    const from = waitsForLink(place, room.moduleOf) ? linkedAt : started;
    if (from === null) return [{ channelId, at: null }];
    // Taken off the blog, the main post takes along what points to it.
    if (!ever.includes(channelId)) return [];
    // Sent again, or changed and approved, it is due from then on.
    const again = Date.parse(delivery.at);
    return [{ channelId, at: Math.max(from + delayMinutes * MINUTE, again) }];
  });
}

function itemsOf(post: PostDoc, room: Room): RunItem[] {
  const { state, id } = post;
  const places = upcoming(post, room);
  const stuck = new Set(stuckPlaces(state, room));
  const stuckOf = (channels: string[]) =>
    channels.filter((channelId) => stuck.has(channelId));
  const timesOf = [
    ...new Set(places.flatMap(({ at }) => (at === null ? [] : [at]))),
  ].sort((one, other) => one - other);

  const slot = slotOf(state);
  if (PLANNED.has(state.status)) {
    if (slot === null || places.length === 0) return [];
    const channels = places.map(({ channelId }) => channelId);
    const approved = isApproved(state, room.rules);
    return [
      {
        key: id,
        post,
        at: slot,
        kind: "post",
        channels,
        isApproved: approved,
        stuck: stuckOf(channels),
        isSure: approved && stuck.size === 0,
        later: timesOf.filter((at) => at > slot),
      },
    ];
  }
  return timesOf.map((at) => {
    const channels = places
      .filter((place) => place.at === at)
      .map(({ channelId }) => channelId);
    return {
      key: `${id} ${at}`,
      post,
      at,
      kind: "teaser",
      channels,
      isApproved: true,
      stuck: stuckOf(channels),
      isSure: stuckOf(channels).length === 0,
      later: [],
    };
  });
}

/** Everything with a time, in order, also what is due already. */
export const runSheet = (posts: readonly PostDoc[], room: Room): RunItem[] =>
  posts
    .flatMap((post) => itemsOf(post, room))
    .sort((one, other) => one.at - other.at);

/** What leaves from now on. */
export const comingUp = (items: readonly RunItem[], now: number): RunItem[] =>
  items.filter(({ at }) => at > now);

export interface Live {
  post: PostDoc;
  /**
   * `due`: its time has come, all of it goes out by itself, and the server
   * looks every few seconds. `late`: the server should have looked by now.
   * `held`: some of it can't go out, whether the server looks or not.
   */
  state: "due" | "late" | "held" | "sending";
  /** Since when it is due, or under way. */
  at: number;
  /** What is due. Null while it is being sent. */
  item: RunItem | null;
}

/** A send that hasn't ended by then is lost, not under way. */
const LOST = 5 * MINUTE;
/** The server looks every 15 seconds. */
const LATE = 2 * MINUTE;
/** After a pause of the server a post still goes out, up to this late. */
export const GRACE = 2 * HOUR;

export const isLate = (at: number, now: number): boolean => now - at >= LATE;

/** The post that leaves at this moment, or should have by now. */
export function liveNow(
  items: readonly RunItem[],
  posts: readonly PostDoc[],
  now: number,
): Live | null {
  for (const post of posts) {
    const sending = post.state.deliveries.find(
      ({ status, at }) => status === "SENDING" && now - Date.parse(at) < LOST,
    );
    if (sending) {
      const at = Date.parse(sending.at);
      return { post, state: "sending", at, item: null };
    }
  }
  const due = items.filter((item) => item.at <= now && item.isApproved);
  const item = due.find(({ isSure }) => isSure) ?? due.at(0);
  if (item === undefined) return null;
  const { post, at, isSure } = item;
  const state = !isSure ? "held" : isLate(at, now) ? "late" : "due";
  return { post, state, at, item };
}
