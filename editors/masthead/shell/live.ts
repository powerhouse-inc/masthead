/** How far a post and its places have got while it is going out. */
import type { Destination, PostState } from "../lib/newsroom.js";
import type { Room } from "../lib/room.js";
import { routeOf } from "../lib/route.js";
import {
  GRACE,
  isLate,
  upcoming,
  type Live,
  type RunItem,
} from "../lib/runsheet.js";
import {
  heldPlaces,
  placeTrouble,
  placesOf,
  refusalTrouble,
  stuckPlaces,
  whyHeld,
  whyStuck,
} from "../lib/places.js";
import { joined } from "../lib/time.js";

/** Where one place of a post is, such as `X: at 10:25`. */
export function progressOf(
  place: Destination,
  state: PostState,
  room: Room,
  now: number,
): string {
  const { channelId } = place;
  const name = room.channelName(channelId);
  const delivery = state.deliveries.find((one) => one.channelId === channelId);
  switch (delivery?.status) {
    case "SENDING":
      return `${name}: sending`;
    case "SENT":
      return `${name}: posted`;
    case "FAILED":
      return `${name}: failed`;
    case "UNCLEAR":
      return `${name}: nobody knows, look at it`;
    case "NEEDS_ACTION":
      return `${name}: paste it now`;
    case "NEEDS_APPROVAL":
      return `${name}: waits for an approval`;
    case "SKIPPED":
      return `${name}: left out`;
    case "WAITING":
    case "QUEUED": {
      if (stuckPlaces(state, room).includes(channelId)) {
        return `${name}: held up`;
      }
      const coming = upcoming({ state }, room);
      const next = coming.find((one) => one.channelId === channelId);
      if (!next) return `${name}: nothing to point to`;
      if (next.at === null) return `${name}: waits for the link`;
      return next.at <= now
        ? `${name}: next`
        : `${name}: at ${room.times.clock(next.at)}`;
    }
    default:
      return name;
  }
}

/** What is going on, in one line. */
export function liveLine(
  { post, state, at, item }: Live,
  room: Room,
  now: number,
): string {
  if (state === "due") return "Going out any moment";
  if (state === "late") {
    return `Due at ${room.times.clock(at)}, and the server is late`;
  }
  const [stuck] = item?.stuck ?? [];
  if (state === "held") {
    return (
      refusalTrouble(post.state, room) ??
      placeTrouble(post.state, stuck, room) ??
      "Held up"
    );
  }
  return placesOf(post.state)
    .map((place) => progressOf(place, post.state, room, now))
    .join(", ");
}

/** The same in sentences, with what comes of it. */
export function liveWords(live: Live, room: Room, now: number): string {
  const { post, state, item, at } = live;
  if (item === null) return "Going out now. The text is locked.";
  const { times } = room;
  const isPost = item.kind === "post";
  const why = isPost
    ? whyHeld(post.state, room)
    : item.stuck.flatMap(
        (channelId) => whyStuck(post.state, channelId, room) ?? [],
      );
  const isNothing = isPost
    ? heldPlaces(post.state, room).length === item.channels.length
    : item.stuck.length === item.channels.length;
  const come = "Its time has come.";
  if (isNothing) return [come, ...why].join(" ");
  if (isLate(at, now)) {
    const due = `It was due at ${times.clock(at)}, but the server hasn’t sent it yet.`;
    const isOver = isPost && now - at > GRACE;
    if (isOver) {
      return `${due} That is more than two hours ago, so it doesn’t go out any more. Give it another slot.`;
    }
    const then = isPost
      ? `If the server is back by ${times.clock(at + GRACE)}, it still goes out.`
      : "It goes out as soon as the server is back.";
    return [due, then, ...why].join(" ");
  }
  if (state === "held") {
    const route = isPost
      ? routeOf(post.state, at, room)
      : teaserWords(item, room);
    return `${come} ${route}`;
  }
  const byHand = item.channels.filter(
    (id) => room.moduleOf(id)?.delivery.kind === "handoff",
  );
  const names = joined(byHand.map(room.channelName));
  return byHand.length > 0
    ? `${come} In a moment somebody can publish it on ${names}.`
    : `${come} It goes out any moment.`;
}

/** What leaves at a time of its own, after the rest of its post. */
export function teaserWords(
  { channels, at, post: { state }, stuck }: RunItem,
  room: Room,
): string {
  const why = stuck.flatMap(
    (channelId) => whyStuck(state, channelId, room) ?? [],
  );
  const going = channels.filter((channelId) => !stuck.includes(channelId));
  if (going.length === 0) return why.join(" ");
  const names = joined(going.map(room.channelName));
  const time = room.times.clock(at);
  const roleOf = (id: string) =>
    state.destinations.find(({ channelId }) => channelId === id)?.role;
  const isMany = going.length > 1;
  if (!going.every((channelId) => roleOf(channelId) === "TEASER")) {
    return [`${names} ${isMany ? "get" : "gets"} it at ${time}.`, ...why].join(
      " ",
    );
  }
  const main = state.destinations.find(({ role }) => role === "MAIN");
  const url = state.deliveries.find(
    ({ channelId }) => channelId === main?.channelId,
  )?.url;
  const link = url ? `, with a link to ${url.replace("https://", "")}` : "";
  const goes = isMany
    ? `The teasers on ${names} go`
    : `The teaser on ${names} goes`;
  return [`${goes} out at ${time}${link}.`, ...why].join(" ");
}
