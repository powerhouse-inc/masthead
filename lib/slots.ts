/**
 * When the publication's weekly slots fall. Shared by the API and the browser
 * app: pure, with the time passed in.
 */
import { tzOffset } from "@date-fns/tz";
import type { SourceOf } from "document-model";
import type { Slot } from "../document-models/publication/v1/definition.js";

export type SlotRule = Pick<SourceOf<typeof Slot>, "id" | "weekday" | "time">;

export interface SlotTime {
  slotId: string;
  at: Date;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const LOOK_AHEAD = 26 * 7 * DAY;

/** How far the zone's clocks are ahead of UTC at this instant. */
function offsetAt(timezone: string, instant: number): number {
  const minutes = tzOffset(timezone, new Date(instant));
  if (Number.isNaN(minutes)) {
    throw new RangeError(`${timezone} isn't a time zone.`);
  }
  return minutes * MINUTE;
}

/**
 * The instant at which the zone's clocks show `wall`, a local time written as
 * if it were UTC. Of a repeated time the first is taken. A time that the clocks
 * skip becomes the first minute after the gap.
 */
export function instantOf(timezone: string, wall: number): number {
  const before = offsetAt(timezone, wall - DAY);
  const after = offsetAt(timezone, wall + DAY);
  const matches = [wall - before, wall - after].filter(
    (instant) => instant + offsetAt(timezone, instant) === wall,
  );
  if (matches.length > 0) return Math.min(...matches);

  // Skipped, so the clocks change between these two instants.
  let early = wall - after;
  let late = wall - before;
  while (late - early > MINUTE) {
    const middle = early + Math.floor((late - early) / MINUTE / 2) * MINUTE;
    if (offsetAt(timezone, middle) === before) early = middle;
    else late = middle;
  }
  return late;
}

/**
 * Every time a slot falls, from `from` up to but not at `to`, in order. Where a
 * clock change puts two slots on one instant, the one listed first gets it.
 */
export function slotTimes(
  slots: readonly SlotRule[],
  timezone: string,
  from: Date,
  to: Date,
): SlotTime[] {
  const localDay = (date: Date) =>
    Math.floor((date.getTime() + offsetAt(timezone, date.getTime())) / DAY);
  // By instant: the time and the slot's place in the list.
  const found = new Map<number, { slotId: string; place: number }>();
  // A day more on each side, for times that a clock change moves.
  for (let day = localDay(from) - 1; day <= localDay(to) + 1; day++) {
    const weekday = new Date(day * DAY).getUTCDay() || 7;
    for (const [place, slot] of slots.entries()) {
      if (slot.weekday !== weekday) continue;
      const [hours, minutes] = slot.time.split(":").map(Number);
      const wall = day * DAY + (hours * 60 + minutes) * MINUTE;
      const at = instantOf(timezone, wall);
      if (at < from.getTime() || at >= to.getTime()) continue;
      if (place < (found.get(at)?.place ?? Infinity)) {
        found.set(at, { slotId: slot.id, place });
      }
    }
  }
  return [...found]
    .sort(([a], [b]) => a - b)
    .map(([at, { slotId }]) => ({ slotId, at: new Date(at) }));
}

/**
 * The slot that falls on this very time, or undefined. A post keeps its time when
 * a slot is changed or removed, or the zone is. So whoever gives that time to a
 * post, as a swap and Undo do, has to ask for its slot again.
 */
export const slotAt = (
  slots: readonly SlotRule[],
  timezone: string,
  at: Date,
): string | undefined =>
  slotTimes(slots, timezone, at, new Date(at.getTime() + 1)).at(0)?.slotId;

/** The next `count` slot times that aren't taken, up to 26 weeks ahead. */
export function nextFreeSlots(
  slots: readonly SlotRule[],
  timezone: string,
  taken: readonly Date[],
  from: Date,
  count: number,
): SlotTime[] {
  const used = new Set(taken.map((date) => date.getTime()));
  const to = new Date(from.getTime() + LOOK_AHEAD);
  return slotTimes(slots, timezone, from, to)
    .filter(({ at }) => !used.has(at.getTime()))
    .slice(0, count);
}
