/**
 * What can help once a channel has refused a post. Only its text and its file
 * can still change then, so a missing title or description leaves one way out.
 */
import { blocking, problems, type Problem } from "../../../lib/compose.js";
import { channelStateIn } from "./channel-state.js";
import type { PostState } from "./newsroom.js";
import { channelTrouble } from "./places.js";
import type { Room } from "./room.js";

export type Help =
  /** Switch it on, sign in or connect it. */
  | "connect"
  /** Change the text. */
  | "text"
  /** Another image or video, or none. */
  | "file"
  /** The same once more. */
  | "again"
  | "leave-out";

/** For the button that leads to the channel: what to do, not what is wrong. */
export function toConnect(channelId: string, room: Room): string {
  const channel = room.channel(channelId);
  if (!channel) return "Look at the integrations";
  if (!room.moduleOf(channelId)) return `Look at ${channel.name}`;
  if (!channel.enabled) return `Switch ${channel.name} on`;
  if (channel.connectionState !== "NEEDS_RECONNECT") {
    return `Connect ${channel.name}`;
  }
  return room.moduleOf(channelId)?.signIn
    ? `Sign in to ${channel.name}`
    : `Connect ${channel.name} again`;
}

const helpFor = ({ code }: Problem): Help | null => {
  if (code.startsWith("media-") || code.startsWith("alt-")) return "file";
  const isFixed =
    code.startsWith("title-") ||
    code === "role-not-offered" ||
    code === "main-without-link";
  return isFixed ? null : "text";
};

/** What is in the way of sending it again, as it is now. */
const stopsAt = (state: PostState, channelId: string, room: Room) =>
  blocking(problems(state, room.moduleOf, channelStateIn(room), channelId));

/** The best first, and nothing that would only fail again. */
export function helpAfterRefusal(
  state: PostState,
  channelId: string,
  room: Room,
): Help[] {
  if (channelTrouble(channelId, room) !== null) return ["connect", "leave-out"];
  const helps = stopsAt(state, channelId, room).map(helpFor);
  // Nothing is known to be wrong, so the channel's own words have to say it.
  if (helps.length === 0) return ["text", "again", "leave-out"];
  if (helps.includes(null)) return ["leave-out"];
  const own = [...new Set(helps)].filter((help) => help !== null);
  return [...own, "leave-out"];
}
