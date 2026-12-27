/** What it does to posts and presets if a channel gets nothing any more. */
import { after, changes } from "../../lib/after.js";
import { placesLost, presetsLost } from "../../lib/consequences.js";
import type { Ready } from "../../lib/newsroom.js";
import { roomOf } from "../../lib/room.js";

export type Leaving = "off" | "disconnect" | "remove";
/** `rekey`: it needs a new sign-in until new keys work. */
export type Losing = Leaving | "rekey";

const stepFor = (leaving: Losing, id: string) =>
  leaving === "off"
    ? changes.setChannelEnabled({ id, enabled: false })
    : leaving === "disconnect"
      ? changes.setChannelConnection({ id, state: "DISCONNECTED" })
      : leaving === "rekey"
        ? changes.setChannelConnection({ id, state: "NEEDS_RECONNECT" })
        : changes.removeChannel({ id });

/** All of it at `now`, or why it isn't possible. */
export function leavingOf(
  ready: Ready,
  channelId: string,
  leaving: Losing,
  now: number,
) {
  const end = after(ready, stepFor(leaving, channelId));
  if (!end.ok) return { why: end.why, lines: [], presets: [] };
  const room = roomOf(ready);
  return {
    why: null,
    lines: placesLost(ready.posts, room, end.room, channelId, now),
    presets: presetsLost(room, end.room),
  };
}
