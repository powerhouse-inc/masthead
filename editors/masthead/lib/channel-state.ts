/** What the checks have to know of a channel, as the publication has it. */
import {
  problems,
  type ChannelOf,
  type Problem,
  type ProblemCode,
} from "../../../lib/compose.js";
import { can } from "../../../lib/roles.js";
import type { PostState } from "./newsroom.js";
import { channelTrouble } from "./places.js";
import { adminsOf, type Room } from "./room.js";

export const channelStateIn =
  (room: Room): ChannelOf =>
  (channelId) => {
    const channel = room.channel(channelId);
    if (!channel) return undefined;
    const { enabled, settings, connectionState } = channel;
    return {
      enabled,
      settings,
      connected: connectionState === "CONNECTED",
      expired: connectionState === "NEEDS_RECONNECT",
    };
  };

/** What only an admin can put right, and says to do under Integrations. */
const ADMINS = new Set<ProblemCode>(["channel-off", "channel-disconnected"]);

/**
 * What stands in the way of a post, in words for this person: whoever can’t
 * change a channel reads whom to ask.
 */
export function problemsIn(
  state: PostState,
  room: Room,
  /** Only this place, which is quick enough to ask for with every key. */
  only?: string,
): Problem[] {
  const found = problems(state, room.moduleOf, channelStateIn(room), only);
  if (can(room.me.role, "manageChannels", false)) return found;
  return found.map((problem) => {
    const { channelId, code } = problem;
    if (channelId === null || !ADMINS.has(code)) return problem;
    const message = `${channelTrouble(channelId, room)}. Ask ${adminsOf(room)}, or take it out of the post.`;
    return { ...problem, message };
  });
}
