/** The next two weeks, slot by slot, and what could fill their gaps. */
import { nextFreeSlots, slotTimes } from "../../../lib/slots.js";
import type { PostDoc, Slot } from "./newsroom.js";
import { whyRefused } from "./places.js";
import type { Room } from "./room.js";
import { isApproved, slotOf } from "./standing.js";
import { DAY } from "./time.js";

export const GAP_DAYS = 14;

export interface Cell {
  at: number;
  slot: Slot | null;
  /** What goes or went out at that time. */
  post: PostDoc | null;
  isFree: boolean;
}

export interface Gap {
  at: number;
  slot: Slot;
  /** An approved post that has no slot and could go here. */
  fits: PostDoc | null;
}

export interface Gaps {
  /** One for each day from today on. */
  days: { at: number; cells: Cell[] }[];
  free: Gap[];
}

export function gapsIn(
  posts: readonly PostDoc[],
  room: Room,
  now: number,
): Gaps {
  const { times, publication } = room;
  const [first] = times.midnights(now - 2 * DAY, now + 1).slice(-1);
  const starts = times
    .midnights(first, first + (GAP_DAYS + 2) * DAY)
    .slice(0, GAP_DAYS + 1);
  const end = starts[GAP_DAYS];

  const planned = new Map<number, PostDoc>();
  for (const post of posts) {
    const at = slotOf(post.state);
    if (at !== null && at >= first && at < end) planned.set(at, post);
  }
  const { slots } = publication;
  const cells = slotTimes(
    slots,
    publication.timezone ?? "UTC",
    new Date(first),
    new Date(end),
  ).map(({ at: date, slotId }): Cell => {
    const at = date.getTime();
    const post = planned.get(at) ?? null;
    planned.delete(at);
    const slot = slots.find(({ id }) => id === slotId) ?? null;
    return { at, slot, post, isFree: post === null && at > now };
  });
  // Posts at a time of their own, as long as they are still to come.
  for (const [at, post] of planned) {
    if (at > now) cells.push({ at, slot: null, post, isFree: false });
  }
  cells.sort((one, other) => one.at - other.at);

  const spare = posts
    .filter(
      ({ state }) =>
        !state.schedule &&
        isApproved(state, room.rules) &&
        whyRefused(state, room) === null,
    )
    .sort((one, other) =>
      (one.state.approvedAt ?? "").localeCompare(other.state.approvedAt ?? ""),
    );
  return {
    days: starts.slice(0, GAP_DAYS).map((at, index) => ({
      at,
      cells: cells.filter(
        (cell) => cell.at >= at && cell.at < starts[index + 1],
      ),
    })),
    free: cells.flatMap(({ at, slot, isFree }) =>
      isFree && slot ? [{ at, slot, fits: spare.shift() ?? null }] : [],
    ),
  };
}

/** The next slots that no post has. */
export function freeSlots(
  posts: readonly PostDoc[],
  { publication }: Room,
  now: number,
  count: number,
): { at: number; slot: Slot }[] {
  const { slots, timezone } = publication;
  const taken = posts.flatMap(({ state }) =>
    state.schedule ? [new Date(state.schedule.slotAt)] : [],
  );
  const from = new Date(now + 1);
  return nextFreeSlots(slots, timezone ?? "UTC", taken, from, count).flatMap(
    ({ at, slotId }) => {
      const slot = slots.find(({ id }) => id === slotId);
      return slot ? [{ at: at.getTime(), slot }] : [];
    },
  );
}
