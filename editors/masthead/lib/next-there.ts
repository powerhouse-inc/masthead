/** What is planned for a channel, and what only waits there. */
import type { PostDoc } from "./newsroom.js";
import { heldPlaces } from "./places.js";
import type { Room } from "./room.js";
import { upcoming } from "./runsheet.js";

interface Coming {
  post: PostDoc;
  /** Null as long as it waits for a link. */
  at: number | null;
}

export interface NextThere {
  /** The next one first. */
  planned: Coming[];
  /** They get nothing there as things are: because of the channel, or the post. */
  held: Coming[];
}

export function nextThere(
  channelId: string,
  posts: readonly PostDoc[],
  room: Room,
  hasWorkflows: boolean,
): NextThere {
  const isCutOff =
    !hasWorkflows && room.moduleOf(channelId)?.delivery.kind === "piece";
  const found: NextThere = { planned: [], held: [] };
  for (const post of posts) {
    const place = upcoming(post, room).find(
      (one) => one.channelId === channelId,
    );
    if (!place) continue;
    const isHeld =
      isCutOff || heldPlaces(post.state, room).includes(channelId);
    found[isHeld ? "held" : "planned"].push({ post, at: place.at });
  }
  const byTime = (one: Coming, other: Coming) =>
    (one.at ?? Number.MAX_VALUE) - (other.at ?? Number.MAX_VALUE);
  found.planned.sort(byTime);
  found.held.sort(byTime);
  return found;
}
