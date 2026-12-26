/** What the checks have to know of a channel, as the publication has it. */
import type { ChannelOf } from "../../../lib/compose.js";
import type { Room } from "./room.js";

export const channelStateIn =
  (room: Room): ChannelOf =>
  (channelId) => {
    const channel = room.channel(channelId);
    if (!channel) return undefined;
    const { enabled, settings, connectionState } = channel;
    return { enabled, settings, connected: connectionState === "CONNECTED" };
  };
