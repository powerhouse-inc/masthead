/** What holds up a post, for whoever can only ask somebody else about it. */
import type { Need } from "./needs.js";
import { channelTrouble, whyUnfit } from "./places.js";
import { adminsOf, type Room } from "./room.js";
import { titleOf } from "./standing.js";
import { wayOutSays } from "./waiting.js";

/** Goes on after the title of the post. */
export function askSays(
  need: Need,
  room: Room,
  now: number,
): { title: string; says: string } {
  const { post } = need;
  const when = need.at == null ? "" : ` ${room.times.whenAt(need.at, now)}`;
  const ask = `Ask ${adminsOf(room)}.`;
  const says = () => {
    switch (need.kind) {
      case "missed":
        return `missed its slot${when}. An editor can give it another one.`;
      case "reconnect": {
        const { channelId } = need;
        const trouble = channelTrouble(channelId, room);
        return `can’t go to ${room.channelName(channelId)}${when}. ${trouble}. ${ask}`;
      }
      case "no-way": {
        const what =
          need.channelId === undefined
            ? "can’t be approved"
            : `can’t go to ${room.channelName(need.channelId)}, as nobody can approve its new text`;
        return `${what}. ${wayOutSays(need.post.state, room, need.channelId)} ${ask}`;
      }
      case "unfit":
        return `is on its way. ${whyUnfit(need.post.state, need.channelId ?? "", room)}`;
      default:
        return "waits for somebody else.";
    }
  };
  return { title: post ? titleOf(post) : "Your posts", says: says() };
}
