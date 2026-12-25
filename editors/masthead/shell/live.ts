/** How far a post and its places have got while it is going out. */
import { waitsForLink } from "../../../lib/deliveries.js";
import type { Destination, PostState } from "../lib/newsroom.js";
import type { Room } from "../lib/room.js";
import type { Live } from "../lib/runsheet.js";
import { placesOf } from "../lib/standing.js";
import { MINUTE } from "../lib/time.js";

export function progressOf(
  place: Destination,
  state: PostState,
  room: Room,
): string {
  const name = room.channelName(place.channelId);
  const find = (id: string | undefined) =>
    state.deliveries.find(({ channelId }) => channelId === id);
  const delivery = find(place.channelId);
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
    case "SKIPPED":
      return `${name}: left out`;
    case "WAITING":
    case "QUEUED": {
      if (!waitsForLink(place, room.moduleOf)) return `${name}: next`;
      const main = find(
        state.destinations.find(({ role }) => role === "MAIN")?.channelId,
      );
      if (main?.status !== "SENT") return `${name}: waits for the link`;
      const at = Date.parse(main.at) + place.delayMinutes * MINUTE;
      return `${name}: at ${room.times.clock(at)}`;
    }
    default:
      return name;
  }
}

/** What is going on, in one line. */
export function liveLine({ post, state, at }: Live, room: Room): string {
  if (state === "due") return "Going out any moment";
  if (state === "late") {
    return `Due at ${room.times.clock(at)}, and the server is late`;
  }
  return placesOf(post.state)
    .map((place) => progressOf(place, post.state, room))
    .join(", ");
}
