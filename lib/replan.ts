/**
 * What becomes of planned posts when the weekly slots fall at other times: after
 * a change of the time zone, or of a slot. The browser app shows it before the
 * change, and the API makes it, so both ask this file. Pure, with the time
 * passed in.
 */
import { slotTimes, type SlotRule } from "./slots.js";

/** A post with a time that is still to come, and that isn't on its way. */
export interface PlannedPost {
  id: string;
  /** In milliseconds. */
  at: number;
  /** The slot that its time came from. */
  slotId: string | null;
}

/** What says when slots fall. */
export interface Clock {
  slots: readonly SlotRule[];
  timezone: string;
}

/** Why a post can't move along. */
export type Stays =
  /** It isn't in a slot, so there is nothing to follow. */
  | "no-slot"
  /** Its slot is removed, or skips that week. */
  | "gone"
  /** Its slot's new time is over. */
  | "past"
  /** Another post is at the new time and stays there. */
  | "taken";

export type Fate = { id: string; from: number } & (
  | { to: number; stays?: undefined; blockedBy?: undefined }
  /** `blockedBy` is the post in the way. */
  | { to: null; stays: Stays; blockedBy?: string }
);

const DAY = 24 * 60 * 60_000;

/** The number of the week, from Monday on, that the zone's calendar shows. */
function weekIn(timezone: string, at: number): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    dateStyle: "short",
  }).format(at);
  const day = Date.parse(`${parts}T00:00:00Z`) / DAY;
  // Day 0 was a Thursday.
  return Math.floor((day + 3) / 7);
}

const fallsOn = ({ slots, timezone }: Clock, slotId: string, at: number) =>
  slotTimes(slots, timezone, new Date(at), new Date(at + 1)).some(
    (time) => time.slotId === slotId,
  );

/** When the slot falls in the week in which the post was planned. */
function nextOf(slotId: string, week: number, at: number, after: Clock) {
  const from = new Date(at - 9 * DAY);
  const times = slotTimes(
    after.slots,
    after.timezone,
    from,
    new Date(at + 9 * DAY),
  );
  return times
    .find(
      (time) =>
        time.slotId === slotId &&
        weekIn(after.timezone, time.at.getTime()) === week,
    )
    ?.at.getTime();
}

/**
 * Every post that the change concerns: where it would go if it moved along with
 * its own slot, or why it can't. With another time zone that is every planned
 * post, since all are shown on another clock then.
 *
 * `taken` are times that no post here can have, such as those of posts that are
 * on their way.
 */
export function replanned(
  posts: readonly PlannedPost[],
  before: Clock,
  after: Clock,
  now: number,
  taken: readonly { id: string; at: number }[] = [],
): Fate[] {
  const isOtherClock = before.timezone !== after.timezone;
  const targets = new Map<string, number>();
  const stays = new Map<string, { stays: Stays; blockedBy?: string }>();
  for (const { id, at, slotId } of posts) {
    if (slotId === null || !fallsOn(before, slotId, at)) {
      if (isOtherClock) stays.set(id, { stays: "no-slot" });
      continue;
    }
    const next = nextOf(slotId, weekIn(before.timezone, at), at, after);
    if (next === at) continue;
    if (next === undefined) stays.set(id, { stays: "gone" });
    else if (next <= now) stays.set(id, { stays: "past" });
    else targets.set(id, next);
  }

  // Whoever is blocked stays, and may block the next one. It ends, since each
  // round takes at least one away.
  for (let isSettled = false; !isSettled;) {
    isSettled = true;
    const used = new Map(taken.map(({ id, at }) => [at, id]));
    for (const { id, at } of posts) if (!targets.has(id)) used.set(at, id);
    for (const { id } of posts) {
      const next = targets.get(id);
      if (next === undefined) continue;
      const blockedBy = used.get(next);
      if (blockedBy === undefined) {
        used.set(next, id);
        continue;
      }
      targets.delete(id);
      stays.set(id, { stays: "taken", blockedBy });
      isSettled = false;
    }
  }

  return posts.flatMap(({ id, at: from }): Fate[] => {
    const to = targets.get(id);
    if (to !== undefined) return [{ id, from, to }];
    const why = stays.get(id);
    return why ? [{ id, from, to: null, ...why }] : [];
  });
}
