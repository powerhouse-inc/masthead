/** What an admin does first in a new publication. */
import { useCallback, useSyncExternalStore } from "react";
import { can } from "../../../lib/roles.js";
import { keepIn, onDevice } from "./device.js";
import type { PostDoc } from "./newsroom.js";
import type { Room } from "./room.js";

export interface FirstStep {
  id: "channel" | "slot" | "colleague" | "post";
  isDone: boolean;
}

/** Empty for whoever can't do them, and once all are done. */
export function firstSteps(posts: readonly PostDoc[], room: Room): FirstStep[] {
  if (!can(room.me.role, "manageSettings", false)) return [];
  const { channels, slots, members } = room.publication;
  const steps: FirstStep[] = [
    {
      id: "channel",
      // The blog is there from the start.
      // Once, not now: what needs a person later is said elsewhere.
      isDone:
        channels.some(
          ({ moduleId, connectionState, accountLabel }) =>
            moduleId !== "blog" &&
            // A sign-in that nobody has finished leaves no account.
            (connectionState === "CONNECTED" || accountLabel != null),
        ) ||
        posts.some(({ state }) =>
          state.deliveries.some(
            ({ channelId, status }) =>
              channelId !== "blog" && status === "SENT",
          ),
        ),
    },
    { id: "slot", isDone: slots.length > 0 },
    { id: "colleague", isDone: members.length > 1 },
    { id: "post", isDone: posts.length > 0 },
  ];
  return steps.every(({ isDone }) => isDone) ? [] : steps;
}

// ── put away ──────────────────────────────────────────────────────────────

const listeners = new Set<() => void>();
function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

/** Whether this person has put the list away, on this device. */
export function usePutAway(
  publicationId: string,
  personId: string,
): [isAway: boolean, putAway: () => void] {
  const key = `masthead:first-steps:${publicationId}:${personId}`;
  const isAway = useSyncExternalStore(
    subscribe,
    () => onDevice.getItem(key) !== null,
  );
  const putAway = useCallback(() => {
    keepIn(onDevice, key, "away");
    for (const listener of listeners) listener();
  }, [key]);
  return [isAway, putAway];
}
