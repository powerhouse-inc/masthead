/**
 * How a post in the plan looks. `look` and `standing` read a post as it is, and
 * this also knows what time it is: once its slot has come, a post is about to go
 * out, late, or in need of another slot, before anything in it has changed.
 */
import type { Delivery, PostState } from "./newsroom.js";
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

/** What a person has to do about a place that was tried already. */
const TROUBLE: Partial<Record<Delivery["status"], (name: string) => string>> = {
  FAILED: (name) => `${name} failed`,
  UNCLEAR: (name) => `Check ${name}`,
  NEEDS_ACTION: (name) => `Publish it on ${name}`,
  NEEDS_APPROVAL: (name) => `${name} needs an approval`,
};

export interface FollowingLook {
  /** Black, if they get it by themselves, and calm once they have been tried. */
  tone: "ink" | "pencil" | "held" | "out";
  stage: "coming" | "sending" | "out";
  /** What is in the way, or went wrong, in a few words. */
  trouble: string | null;
}

/** How places that follow on another day stand. */
export function followingLook(
  state: PostState,
  channels: readonly string[],
  room: Room,
): FollowingLook {
  const tried = state.deliveries.filter(
    ({ channelId, status }) =>
      channels.includes(channelId) &&
      status !== "WAITING" &&
      status !== "QUEUED",
  );
  const wentWrong = tried
    .flatMap(
      ({ channelId, status }) =>
        TROUBLE[status]?.(room.channelName(channelId)) ?? [],
    )
    .at(0);
  if (tried.length === channels.length) {
    const isSending = tried.some(({ status }) => status === "SENDING");
    const stage = isSending ? "sending" : "out";
    return { tone: "out", stage, trouble: wentWrong ?? null };
  }
  const stage = "coming";
  // Another one still waits, and that is no reason to say nothing.
  if (wentWrong) return { tone: "held", stage, trouble: wentWrong };
  if (PLANNED.has(state.status) && !isApproved(state, room.rules)) {
    return { tone: "pencil", stage, trouble: null };
  }
  const held = heldPlaces(state, room).filter((id) => channels.includes(id));
  if (held.length === 0) return { tone: "ink", stage, trouble: null };
  const trouble =
    held
      .flatMap((channelId) => placeTrouble(state, channelId, room) ?? [])
      .at(0) ??
    refusalTrouble(state, room) ??
    "Held up with the main post";
  return { tone: "held", stage, trouble };
}
