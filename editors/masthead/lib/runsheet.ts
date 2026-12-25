/** What leaves next, and when: planned posts, and teasers of posts that are out. */
import { waitsForLink } from "../../../lib/deliveries.js";
import type { Delivery, PostDoc, PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { isApproved, slotOf } from "./standing.js";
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
  /** Goes out by itself, without anybody. */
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

function planned(post: PostDoc, room: Room, now: number): RunItem[] {
  const { state, id } = post;
  const at = slotOf(state);
  if (!PLANNED.has(state.status) || at === null || at <= now) return [];
  const main = state.destinations.find(({ role }) => role === "MAIN");
  const byHand =
    main && room.moduleOf(main.channelId)?.delivery.kind === "handoff";
  const delayed = state.destinations.filter(
    (place) =>
      place.delayMinutes > 0 &&
      // Nobody knows yet when the link will be there.
      !(byHand && waitsForLink(place, room.moduleOf)),
  );
  const times = delayed.map(({ delayMinutes }) => at + delayMinutes * MINUTE);
  return [
    {
      key: id,
      post,
      at,
      kind: "post",
      channels: state.destinations.map(({ channelId }) => channelId),
      isSure: isApproved(state, room.rules),
      later: [...new Set(times)].sort((one, other) => one - other),
    },
  ];
}

/** When each place that is still waiting gets its text, if that is known. */
function followers(post: PostDoc, room: Room, now: number): RunItem[] {
  const { state, id } = post;
  if (state.status !== "PUBLISHING" || !state.publishingStartedAt) return [];
  const deliveryOf = (channelId: string): Delivery | undefined =>
    state.deliveries.find((delivery) => delivery.channelId === channelId);
  const main = state.destinations.find(({ role }) => role === "MAIN");
  const sent = main && deliveryOf(main.channelId);
  const groups = new Map<number, string[]>();
  for (const place of state.destinations) {
    const delivery = deliveryOf(place.channelId);
    if (delivery?.status !== "WAITING" && delivery?.status !== "QUEUED") {
      continue;
    }
    if (!delivery.approved) continue;
    let from = Date.parse(state.publishingStartedAt);
    if (waitsForLink(place, room.moduleOf)) {
      if (sent?.status !== "SENT" || !sent.url) continue;
      from = Date.parse(sent.at);
    }
    const at = from + place.delayMinutes * MINUTE;
    if (at <= now) continue;
    groups.set(at, [...(groups.get(at) ?? []), place.channelId]);
  }
  return [...groups].map(([at, channels]) => ({
    key: `${id} ${at}`,
    post,
    at,
    kind: "teaser",
    channels,
    isSure: true,
    later: [],
  }));
}

/** Everything that leaves from now on, in order. */
export const runSheet = (
  posts: readonly PostDoc[],
  room: Room,
  now: number,
): RunItem[] =>
  posts
    .flatMap((post) => [
      ...planned(post, room, now),
      ...followers(post, room, now),
    ])
    .sort((one, other) => one.at - other.at);

/** A send that hasn't ended by then is lost, not under way. */
const LOST = 5 * MINUTE;

/** The post that is being sent at this moment, if any. */
export const sendingNow = (
  posts: readonly PostDoc[],
  now: number,
): PostDoc | undefined =>
  posts.find(({ state }) =>
    state.deliveries.some(
      ({ status, at }) => status === "SENDING" && now - Date.parse(at) < LOST,
    ),
  );
