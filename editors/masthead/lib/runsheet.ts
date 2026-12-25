/** What leaves next, and when: planned posts, and teasers of posts that are out. */
import { waitsForLink } from "../../../lib/deliveries.js";
import type { PostDoc, PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { isApproved, placesOf, slotOf, stuckPlaces } from "./standing.js";
import { MINUTE } from "./time.js";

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

/** Every place that is still to get the post, and when. */
export function upcoming({ state }: PostDoc, room: Room): Upcoming[] {
  const slot = slotOf(state);
  const places = placesOf(state);
  const main = places.find(({ role }) => role === "MAIN");
  if (PLANNED.has(state.status)) {
    if (slot === null) return [];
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
  return places.flatMap((place): Upcoming[] => {
    const { channelId, delayMinutes } = place;
    const delivery = deliveryOf(channelId);
    const waits =
      delivery?.status === "WAITING" || delivery?.status === "QUEUED";
    if (!waits || !delivery.approved) return [];
    const from = waitsForLink(place, room.moduleOf) ? linkedAt : started;
    return [
      { channelId, at: from === null ? null : from + delayMinutes * MINUTE },
    ];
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
    if (slot === null) return [];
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
   * `due`: its time has come, and the server looks every few seconds. `late`:
   * it should have looked by now.
   */
  state: "due" | "late" | "sending";
  /** When it was due. */
  at: number;
}

/** A send that hasn't ended by then is lost, not under way. */
const LOST = 5 * MINUTE;
/** The server looks every 15 seconds. */
const LATE = 2 * MINUTE;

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
    if (sending) return { post, state: "sending", at: Date.parse(sending.at) };
  }
  const due = items.find((item) => item.at <= now && item.isApproved);
  if (due === undefined) return null;
  const { post, at } = due;
  return { post, state: now - at < LATE ? "due" : "late", at };
}
