/** Where a post goes, as a sentence. */
import { waitsForLink } from "../../../lib/deliveries.js";
import type { Destination, PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { isApproved, stuckPlaces } from "./standing.js";
import { capital, joined, MINUTE } from "./time.js";

/**
 * Where the post goes and when, for the moment it is planned for. It says would
 * as long as the post stays here, and an approved post's places that can't get
 * it are left out: `whyStuck` has a sentence for those.
 */
export function routeOf(state: PostState, at: number, room: Room): string {
  const { clock } = room.times;
  const names = (places: Destination[]) =>
    joined(places.map(({ channelId }) => room.channelName(channelId)));
  if (state.destinations.length === 0) {
    return "Nobody has chosen where it goes yet.";
  }
  const main = state.destinations.find(({ role }) => role === "MAIN");
  const stuck = new Set(stuckPlaces(state, room));
  const others = state.destinations.filter((place) => place !== main);
  const stays = main
    ? stuck.has(main.channelId)
    : others.every(({ channelId }) => stuck.has(channelId));
  const would = stays || !isApproved(state, room.rules);

  const byHand =
    main && room.moduleOf(main.channelId)?.delivery.kind === "handoff";
  const later = (place: Destination) =>
    byHand && waitsForLink(place, room.moduleOf) ? null : place.delayMinutes;
  const following = others.filter(
    ({ channelId }) => would || !stuck.has(channelId),
  );
  /** Those that go at the same time, the earliest first and the unknown last. */
  const groups = [...new Set(following.map(later))]
    .sort((one, other) => (one ?? Infinity) - (other ?? Infinity))
    .map((delay) => ({
      delay,
      places: following.filter((place) => later(place) === delay),
    }));
  const goes = would ? "Would go out" : "Goes out";
  if (!main) {
    const [first, ...rest] = groups;
    const start = clock(at + (first.delay ?? 0) * MINUTE);
    const more = rest.map(
      ({ delay, places }) =>
        `to ${names(places)} at ${clock(at + (delay ?? 0) * MINUTE)}`,
    );
    return `${goes} at ${start} to ${joined([names(first.places), ...more])}.`;
  }
  const follow = groups.map(({ delay, places }, index) => {
    const verb = would
      ? "would follow "
      : places.length > 1
        ? "follow "
        : "follows ";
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
  if (byHand) {
    const publishes = would ? "would publish" : "publishes";
    return `At ${clock(at)} someone ${publishes} it on ${name}.${rest}`;
  }
  const place = name === "Blog" ? "the blog" : name;
  return `${goes} at ${clock(at)} on ${place}.${rest}`;
}
