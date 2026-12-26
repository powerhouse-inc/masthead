/**
 * What somebody has chosen for a new post so far, before there is one. It is
 * kept in the tab, so it outlasts a reload, a failed try and a look elsewhere.
 */
import { slotTimes } from "../../../lib/slots.js";
import { can } from "../../../lib/roles.js";
import { freshAttempt, type Attempt, type Wanted } from "./create-once.js";
import type { PostDoc, Slot } from "./newsroom.js";
import { newNonce } from "./once.js";
import type { Place } from "./place.js";
import {
  mainIn,
  mainOffers,
  offers,
  settled,
  withMain,
  type PlaceChoice,
} from "./picking.js";
import { presetIn, whyUnusable, type Preset, samePlaces } from "./presets.js";
import type { Room } from "./room.js";
import { slotOf, titleOf } from "./standing.js";
import { HOUR } from "./time.js";

/** When it goes out: at the next slot that suits it, later, or at this time. */
export type When =
  | { kind: "next" }
  | { kind: "later" }
  | { kind: "at"; at: number; slotId: string | null };

export type Start = "blank" | "brief" | "ai";

export interface NewDraft {
  /** Its own, whatever becomes of its try. */
  id: string;
  /** The slot that came with the screen, so that a new one can be told apart. */
  opened: string | null;
  places: PlaceChoice[];
  /** The last combination that is no preset. It can always be chosen again. */
  own: PlaceChoice[] | null;
  start: Start;
  title: string;
  brief: string;
  when: When;
  attempt: Attempt;
}

/** What this person did last time, on this device. */
export interface LastTime {
  /** Null if it was none of the presets. */
  presetId: string | null;
  places: PlaceChoice[];
  isLater: boolean;
}

// ── how it starts ─────────────────────────────────────────────────────────

/** The slot in the address `#/new/<time>/<slot>`, if there is one. */
export function slotIn({ id, detail }: Place): Wanted["slot"] {
  const at = id === null ? NaN : Date.parse(id);
  return Number.isNaN(at) ? null : { at, slotId: detail };
}

type Chosen = Pick<NewDraft, "places" | "own">;

const fromPreset = ({ destinations }: Preset, room: Room): Chosen => ({
  places: settled(destinations, room).places,
  own: null,
});

/** Something that works, for somebody of whom nothing is known. */
function usual(room: Room): Chosen {
  const preset = room.publication.presets.find(
    ({ destinations }) => whyUnusable(destinations, room) === null,
  );
  if (preset) return fromPreset(preset, room);
  const main = mainOffers([], room).at(0);
  const alone = offers([], room).at(0);
  const places = main
    ? withMain([], main.channelId, room).places
    : alone
      ? [{ ...alone, delayMinutes: 0 }]
      : [];
  return { places, own: null };
}

function likeLastTime(last: LastTime, room: Room): Chosen | null {
  const preset = room.publication.presets.find(
    ({ id }) => id === last.presetId,
  );
  if (preset) {
    const isUsable = whyUnusable(preset.destinations, room) === null;
    return isUsable ? fromPreset(preset, room) : null;
  }
  const { places } = settled(last.places, room);
  if (places.length === 0 || whyUnusable(places, room) !== null) return null;
  return { places, own: places };
}

/** What the slot's preset says, or why it can't be followed. */
function fromSlot(
  slot: Wanted["slot"],
  room: Room,
): { chosen: Chosen | null; note: string | null } {
  const { slots, presets } = room.publication;
  const presetId = slots.find(({ id }) => id === slot?.slotId)?.presetId;
  const preset = presets.find(({ id }) => id === presetId);
  if (!preset) return { chosen: null, note: null };
  const why = whyUnusable(preset.destinations, room);
  if (why === null) return { chosen: fromPreset(preset, room), note: null };
  const note = `This slot is for “${preset.name}”, and that can’t be used now: ${why}.`;
  return { chosen: null, note };
}

export interface Opened {
  draft: NewDraft;
  /** What is different from what one would expect. */
  notes: string[];
  /** It goes on with something that was begun before. */
  isBack: boolean;
}

export function openDraft({
  place,
  kept,
  last,
  room,
}: {
  place: Place;
  /** What was begun, and not made. */
  kept: NewDraft | null;
  last: LastTime | null;
  room: Room;
}): Opened {
  const slot = slotIn(place);
  const opened = slot && `${slot.at} ${slot.slotId ?? ""}`;
  const came = fromSlot(slot, room);
  const when: When = slot
    ? { kind: "at", ...slot }
    : { kind: last?.isLater ? "later" : "next" };
  if (kept) {
    const isSame = opened === null || opened === kept.opened;
    if (isSame) {
      const { places, notes } = settled(kept.places, room);
      return { draft: { ...kept, places }, notes, isBack: true };
    }
    // Another slot was opened. The words stay, and the slot decides the rest.
    return {
      draft: {
        ...kept,
        ...(came.chosen && { ...came.chosen, own: kept.own }),
        opened,
        when,
      },
      notes: came.note === null ? [] : [came.note],
      isBack: true,
    };
  }
  const chosen =
    came.chosen ?? (last && likeLastTime(last, room)) ?? usual(room);
  return {
    draft: {
      id: newNonce(),
      opened,
      ...chosen,
      start: "blank",
      title: "",
      brief: "",
      when,
      attempt: freshAttempt(),
    },
    notes: came.note === null ? [] : [came.note],
    isBack: false,
  };
}

// ── choosing ──────────────────────────────────────────────────────────────

export const withPreset = (
  draft: NewDraft,
  preset: Preset,
  room: Room,
): NewDraft => ({ ...draft, ...fromPreset(preset, room), own: draft.own });

export function withPlaces(
  draft: NewDraft,
  places: PlaceChoice[],
  room: Room,
): NewDraft {
  return presetIn(places, room)
    ? { ...draft, places }
    : { ...draft, places, own: places };
}

// ── when ──────────────────────────────────────────────────────────────────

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

/** The slot that the post would get now. */
export function slotFor(
  { when, places }: Pick<NewDraft, "when" | "places">,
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

// ── what is made of it ────────────────────────────────────────────────────

/** Whether two states of a draft ask for the same post. */
export const sameChoice = (one: NewDraft, other: NewDraft) =>
  one.title.trim() === other.title.trim() &&
  one.brief.trim() === other.brief.trim() &&
  samePlaces(one.places, other.places) &&
  JSON.stringify(one.when) === JSON.stringify(other.when);

export function wantedFrom(
  draft: NewDraft,
  free: readonly FreeSlot[],
  room: Room,
  now: number,
): Wanted {
  return {
    title: draft.title.trim(),
    brief: draft.brief.trim(),
    status: "DRAFT",
    destinations: draft.places,
    slot: can(room.me.role, "schedule", false)
      ? slotFor(draft, free, room, now)
      : null,
  };
}
