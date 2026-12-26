/** Where a post goes, as a sentence. */
import { waitsForLink } from "../../../lib/deliveries.js";
import type { Destination, PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { heldPlaces, inSentence, whyHeld } from "./places.js";
import { isApproved } from "./standing.js";
import { capital, joined, MINUTE } from "./time.js";

/**
 * Where the post goes and when, for the moment it is planned for. It says would
 * as long as it isn't approved. After that, each place either gets it, or a
 * sentence says why not.
 */
export function routeOf(state: PostState, at: number, room: Room): string {
  if (state.destinations.length === 0) {
    return "Nobody has chosen where it goes yet.";
  }
  if (!isApproved(state, room.rules)) {
    return goingTo(state.destinations, at, room, true);
  }
  const held = heldPlaces(state, room);
  const going = state.destinations.filter(
    ({ channelId }) => !held.includes(channelId),
  );
  return [
    ...(going.length > 0 ? [goingTo(going, at, room, false)] : []),
    ...whyHeld(state, room),
  ].join(" ");
}

/** What happens at these places. There has to be one. */
function goingTo(
  places: readonly Destination[],
  at: number,
  room: Room,
  would: boolean,
): string {
  /** With its day, as soon as that isn't the one the post is planned for. */
  const after = (delay: number | null) =>
    room.times.clockAfter(at + (delay ?? 0) * MINUTE, at);
  const names = (some: Destination[]) =>
    joined(some.map(({ channelId }) => room.channelName(channelId)));
  const main = places.find(({ role }) => role === "MAIN");
  const following = places.filter((place) => place !== main);

  const byHand =
    main && room.moduleOf(main.channelId)?.delivery.kind === "handoff";
  const later = (place: Destination) =>
    byHand && waitsForLink(place, room.moduleOf) ? null : place.delayMinutes;
  /** Those that go at the same time, the earliest first and the unknown last. */
  const groups = [...new Set(following.map(later))]
    .sort((one, other) => (one ?? Infinity) - (other ?? Infinity))
    .map((delay) => ({
      delay,
      some: following.filter((place) => later(place) === delay),
    }));
  const goes = would ? "Would go out" : "Goes out";
  if (!main) {
    const [first, ...rest] = groups;
    const more = rest.map(
      ({ delay, some }) => `to ${names(some)} ${after(delay)}`,
    );
    return `${goes} ${after(first.delay)} to ${joined([names(first.some), ...more])}.`;
  }
  const follow = groups.map(({ delay, some }, index) => {
    const verb = would
      ? "would follow "
      : some.length > 1
        ? "follow "
        : "follows ";
    const when =
      delay === null
        ? "once the link is here"
        : delay === 0
          ? "at once"
          : after(delay);
    return `${names(some)} ${index === 0 ? verb : ""}${when}`;
  });
  const rest = follow.length > 0 ? ` ${capital(joined(follow))}.` : "";
  const name = room.channelName(main.channelId);
  if (byHand) {
    const publishes = would ? "would publish" : "publishes";
    return `At ${room.times.clock(at)} someone ${publishes} it on ${name}.${rest}`;
  }
  return `${goes} ${after(0)} on ${inSentence(main.channelId, room)}.${rest}`;
}
