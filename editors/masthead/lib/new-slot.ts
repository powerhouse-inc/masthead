/** The slot that a new post would get, and what can happen to it meanwhile. */
import { slotTimes } from "../../../lib/slots.js";
import type { Wanted } from "./create-once.js";
import type { PostDoc, Slot } from "./newsroom.js";
import { mainIn, type PlaceChoice } from "./picking.js";
import type { Room } from "./room.js";
import { slotOf, titleOf } from "./standing.js";
import { HOUR } from "./time.js";

/** When it goes out: at the next slot that suits it, later, or at this time. */
export type When =
  | { kind: "next" }
  | { kind: "later" }
  | { kind: "at"; at: number; slotId: string | null };

export interface FreeSlot {
  at: number;
  slot: Slot;
}

/** Less time than that isn't enough to write a post and have it approved. */
const ENOUGH = HOUR;

/**
 * The next slot that is meant for such a post: its preset has the same main
 * place, or none either. If there is none, the next one that is meant for
 * nothing in particular, and then the next one of all.
 */
export function nextSlotFor(
  places: readonly PlaceChoice[],
  free: readonly FreeSlot[],
  { publication }: Room,
  now: number,
): FreeSlot | null {
  const inTime = free.filter(({ at }) => at >= now + ENOUGH);
  const main = mainIn(places)?.channelId;
  const presetOf = ({ slot }: FreeSlot) =>
    publication.presets.find(({ id }) => id === slot.presetId);
  const isFor = (one: FreeSlot) => {
    const preset = presetOf(one);
    return preset && mainIn(preset.destinations)?.channelId === main;
  };
  return (
    inTime.find(isFor) ??
    inTime.find((one) => !presetOf(one)) ??
    inTime.at(0) ??
    null
  );
}

/** The next slot of all, if another one is offered, and what it is meant for. */
export function soonerSlot(
  places: readonly PlaceChoice[],
  free: readonly FreeSlot[],
  room: Room,
  now: number,
): (FreeSlot & { isFor: string | null }) | null {
  const first = free.find(({ at }) => at >= now + ENOUGH);
  const next = nextSlotFor(places, free, room, now);
  if (!first || first === next) return null;
  const preset = room.publication.presets.find(
    ({ id }) => id === first.slot.presetId,
  );
  return { ...first, isFor: preset?.name ?? null };
}

/** The slot that the post would get now. */
export function slotFor(
  { when, places }: { when: When; places: readonly PlaceChoice[] },
  free: readonly FreeSlot[],
  room: Room,
  now: number,
): Wanted["slot"] {
  if (when.kind === "later") return null;
  if (when.kind === "at") return { at: when.at, slotId: when.slotId };
  const next = nextSlotFor(places, free, room, now);
  return next && { at: next.at, slotId: next.slot.id };
}

export interface SlotTrouble {
  /** The post can't be made with it. Otherwise it is made without a slot. */
  stops: boolean;
  text: string;
}

/** What has happened to a chosen slot while somebody was still choosing. */
export function slotTrouble(
  when: When,
  posts: readonly PostDoc[],
  { publication }: Room,
  now: number,
): SlotTrouble | null {
  if (when.kind !== "at") return null;
  const { at, slotId } = when;
  if (at <= now) {
    return { stops: true, text: "This time has passed. Choose a later one." };
  }
  if (slotId === null) return null;
  const isThere = slotTimes(
    publication.slots,
    publication.timezone ?? "UTC",
    new Date(at),
    new Date(at + 1),
  ).some((time) => time.slotId === slotId);
  if (!isThere) {
    const text = "This slot isn’t there any more. Choose another one.";
    return { stops: true, text };
  }
  const other = posts.find(
    ({ state }) => state.status !== "ARCHIVED" && slotOf(state) === at,
  );
  if (!other) return null;
  const text = `“${titleOf(other)}” has this slot now. Choose another one, or the post starts without a slot.`;
  return { stops: false, text };
}

/** So many weeks ahead there is always one for every kind of post. */
export const SLOTS_AHEAD = 60;
