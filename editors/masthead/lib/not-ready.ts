/** The channels that can't be chosen for a post now, and why. */
import type { IntegrationModule } from "../../../integrations/types.js";
import type { Channel } from "./newsroom.js";
import type { PlaceChoice } from "./picking.js";
import { channelTrouble } from "./places.js";
import type { Room } from "./room.js";

export interface NotReady {
  /** Channels that get nothing at the moment. */
  stuck: {
    channelId: string;
    moduleId: string;
    name: string;
    why: string;
    /** What somebody who may do it can do, if there is something. */
    toDo: string | null;
  }[];
  /** What this publication has no channel for. */
  more: { id: string; name: string }[];
}

/** Why it gets nothing, beside its name. Only for one that `channelTrouble` has. */
function stateOf({ id, enabled, connectionState }: Channel, room: Room) {
  if (!room.moduleOf(id)) {
    return { why: "Its integration is missing here", toDo: null };
  }
  if (!enabled) return { why: "Switched off", toDo: "Switch it on" };
  return connectionState === "NEEDS_RECONNECT"
    ? { why: "Needs a new sign-in", toDo: "Sign in" }
    : { why: "Not connected", toDo: "Connect" };
}

/** What isn't chosen and can't be, with the reason. */
export function notReady(
  places: readonly PlaceChoice[],
  room: Room,
  modules: readonly IntegrationModule[],
): NotReady {
  const { channels } = room.publication;
  return {
    stuck: channels.flatMap((channel) => {
      const { id: channelId, moduleId, name } = channel;
      const isChosen = places.some((one) => one.channelId === channelId);
      return isChosen || channelTrouble(channelId, room) === null
        ? []
        : [{ channelId, moduleId, name, ...stateOf(channel, room) }];
    }),
    more: modules
      .filter(({ id }) => channels.every(({ moduleId }) => moduleId !== id))
      .map(({ id, name }) => ({ id, name })),
  };
}
