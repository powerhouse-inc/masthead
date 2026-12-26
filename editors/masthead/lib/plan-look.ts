/**
 * How a post in the plan looks. `look` and `standing` read a post as it is, and
 * this also knows what time it is: once its slot has come, a post is about to go
 * out, late, or in need of another slot, before anything in it has changed.
 */
import type { PostState } from "./newsroom.js";
import {
  heldPlaces,
  placeTrouble,
  refusalTrouble,
  whyRefused,
} from "./places.js";
import type { Room } from "./room.js";
import { GRACE, isLate } from "./runsheet.js";
import {
  goesOut,
  isApproved,
  look,
  missedSlotOf,
  slotOf,
  standing,
  type Look,
  type Standing,
} from "./standing.js";

/** Not on its way yet. */
const PLANNED = new Set<PostState["status"]>([
  "IDEA",
  "DRAFT",
  "IN_REVIEW",
  "CHANGES_REQUESTED",
  "APPROVED",
]);

/** Whether it isn't out yet and has no time any more at which it could be. */
export function needsSlot(state: PostState, room: Room, now: number): boolean {
  if (!PLANNED.has(state.status)) return false;
  const at = slotOf(state);
  if (at === null || missedSlotOf(state, room.rules) !== null) return true;
  if (at > now) return false;
  // The server hasn't looked yet, and will say that it was missed.
  return (
    !isApproved(state, room.rules) ||
    whyRefused(state, room) !== null ||
    now - at > GRACE
  );
}

export function planLook(
  state: PostState,
  room: Room,
  now: number,
): Look & Standing {
  const plain = { ...look(state, room, now), ...standing(state, room) };
  const at = slotOf(state);
  if (!PLANNED.has(state.status) || at === null || at > now) return plain;
  if (missedSlotOf(state, room.rules) !== null) return plain;
  if (needsSlot(state, room, now)) {
    const tone = isApproved(state, room.rules) ? "held" : "pencil";
    const text = "Needs another slot";
    return { tone, red: true, soon: false, idea: false, text, urgent: true };
  }
  if (!goesOut(state, room)) return plain;
  return isLate(at, now)
    ? { ...plain, text: "Late, not sent yet", urgent: true }
    : { ...plain, text: "Goes out any moment" };
}

/**
 * How places that follow on another day stand. Black, if they get it by
 * themselves. Otherwise `trouble` says in a few words what is in the way.
 */
export function followingLook(
  state: PostState,
  channels: readonly string[],
  room: Room,
): { tone: "ink" | "pencil" | "held"; trouble: string | null } {
  if (PLANNED.has(state.status) && !isApproved(state, room.rules)) {
    return { tone: "pencil", trouble: null };
  }
  const held = heldPlaces(state, room).filter((id) => channels.includes(id));
  if (held.length === 0) return { tone: "ink", trouble: null };
  const trouble = held
    .flatMap((channelId) => placeTrouble(state, channelId, room) ?? [])
    .at(0);
  return {
    tone: "held",
    trouble:
      trouble ?? refusalTrouble(state, room) ?? "Held up with the main post",
  };
}
