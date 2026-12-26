/** What the calendar shows on each day: slots, posts and their teasers. */
import { slotTimes } from "../../../lib/slots.js";
import type { PostDoc, PostState, Slot } from "./newsroom.js";
import type { Room } from "./room.js";
import { upcoming } from "./runsheet.js";
import { goesOut, isApproved, missedSlotOf, slotOf } from "./standing.js";
import { DAY, MINUTE, type Times } from "./time.js";
import { startOf, type Day } from "./weeks.js";

/** Places that get a post at the same time, later than its slot. */
export interface Following {
  /** Null as long as nobody knows, because they wait for a link. */
  at: number | null;
  channels: string[];
}

/** Teasers on another day than their main post. */
export interface Teasers {
  post: PostDoc;
  channels: string[];
}

/** A time on a day, and what is there. */
export interface Spot {
  at: number;
  /** Null for a time that no slot has. */
  slot: Slot | null;
  isPast: boolean;
  /** The posts that have this time. A slot has one, unless somebody chose its time by hand. */
  posts: PostDoc[];
  /** Posts that had this time and didn't go out. They need a new one. */
  missed: PostDoc[];
  teasers: Teasers[];
}

export interface CalendarDay {
  day: Day;
  start: number;
  /** How much longer it is than others, in milliseconds. Not 0 when the clocks change. */
  longer: number;
  spots: Spot[];
}

export const isFree = ({ slot, isPast, posts }: Spot): boolean =>
  slot !== null && !isPast && posts.length === 0;

/** Put away before it went out. Afterwards a post stays where it was. */
const isPutAway = ({ status, publishedAt }: PostState) =>
  status === "ARCHIVED" && !publishedAt;

/**
 * The time that a post has, or null. One that was put away after it went out
 * has lost its slot, and only the moment it was sent is known.
 */
export function heldTime(state: PostState): number | null {
  const slot = slotOf(state);
  if (slot !== null || !state.publishedAt) return slot;
  const { publishingStartedAt } = state;
  if (!publishingStartedAt) return null;
  // The server looks every few seconds, so this is the minute of its slot.
  return Math.floor(Date.parse(publishingStartedAt) / MINUTE) * MINUTE;
}

/** When the places after the first get it. Only what is still to come has a time. */
export function followingOf(post: PostDoc, room: Room): Following[] {
  const { state } = post;
  const slot = slotOf(state);
  const found = new Map<number | null, string[]>();
  for (const { channelId, at } of upcoming(post, room)) {
    if (at === slot && at !== null) continue;
    found.set(at, [...(found.get(at) ?? []), channelId]);
  }
  return [...found]
    .map(([at, channels]) => ({ at, channels }))
    .sort((one, other) => (one.at ?? Infinity) - (other.at ?? Infinity));
}

/** The days from `from` up to but not at `to`. */
export function daysOf(
  posts: readonly PostDoc[],
  room: Room,
  now: number,
  { from, to }: { from: Day; to: Day },
): CalendarDay[] {
  const { times, publication } = room;
  const starts = Array.from({ length: to - from + 1 }, (_, index) =>
    startOf(times, from + index),
  );
  const [first, end] = [starts[0], starts[to - from]];

  const spots = new Map<number, Spot>();
  const spotAt = (at: number): Spot => {
    const known = spots.get(at);
    if (known) return known;
    const isPast = at <= now;
    const spot = { at, slot: null, isPast, posts: [], missed: [], teasers: [] };
    spots.set(at, spot);
    return spot;
  };
  const isShown = (at: number | null): at is number =>
    at !== null && at >= first && at < end;

  const { slots, timezone } = publication;
  const falls = slotTimes(
    slots,
    timezone ?? "UTC",
    new Date(first),
    new Date(end),
  );
  for (const { at, slotId } of falls) {
    const slot = slots.find(({ id }) => id === slotId) ?? null;
    spotAt(at.getTime()).slot = slot;
  }
  for (const post of posts) {
    const { state } = post;
    if (isPutAway(state)) continue;
    const at = heldTime(state);
    if (isShown(at)) spotAt(at).posts.push(post);
    const missedAt = state.missedAt ? Date.parse(state.missedAt) : null;
    if (isShown(missedAt)) spotAt(missedAt).missed.push(post);
    if (at === null) continue;
    for (const { at: later, channels } of followingOf(post, room)) {
      if (!isShown(later) || times.day(later) === times.day(at)) continue;
      spotAt(later).teasers.push({ post, channels });
    }
  }

  const sorted = [...spots.values()].sort((one, other) => one.at - other.at);
  return starts.slice(0, -1).map((start, index) => ({
    day: from + index,
    start,
    longer: starts[index + 1] - start - DAY,
    spots: sorted.filter(({ at }) => at >= start && at < starts[index + 1]),
  }));
}

/** The rows of a week's table: every clock time that something has in it. */
export const clocksOf = (
  days: readonly CalendarDay[],
  { clock }: Times,
): string[] =>
  [
    ...new Set(days.flatMap(({ spots }) => spots.map(({ at }) => clock(at)))),
  ].sort();

// ── posts without a slot ──────────────────────────────────────────────────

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
  // The server hasn't looked yet, but this one can't go out.
  return at <= now && !isApproved(state, room.rules);
}

/** What could go out soonest comes first. */
const TURN: Record<PostState["status"], number> = {
  APPROVED: 1,
  IN_REVIEW: 2,
  CHANGES_REQUESTED: 3,
  DRAFT: 4,
  IDEA: 5,
  PUBLISHING: 6,
  PUBLISHED: 6,
  ARCHIVED: 6,
};

/** The posts to plan: what missed its slot, then how far each one is. */
export function withoutSlot(
  posts: readonly PostDoc[],
  room: Room,
  now: number,
): PostDoc[] {
  const turn = ({ state }: PostDoc) =>
    missedSlotOf(state, room.rules) === null && slotOf(state) === null
      ? TURN[state.status]
      : 0;
  return posts
    .filter(({ state }) => needsSlot(state, room, now))
    .sort((one, other) => turn(one) - turn(other));
}

// ── how the plan stands ───────────────────────────────────────────────────

export interface Outlook {
  /** Go out by themselves. */
  sure: number;
  notApproved: number;
  /** Approved, and something is in the way all the same. */
  held: number;
  free: number;
}

/** What is still to come on these days. */
export function outlookOf(days: readonly CalendarDay[], room: Room): Outlook {
  const coming = days.flatMap(({ spots }) =>
    spots.filter(({ isPast }) => !isPast),
  );
  const states = coming.flatMap(({ posts }) => posts.map(({ state }) => state));
  const approved = states.filter((state) => isApproved(state, room.rules));
  const sure = approved.filter((state) => goesOut(state, room)).length;
  return {
    sure,
    held: approved.length - sure,
    notApproved: states.length - approved.length,
    free: coming.filter(isFree).length,
  };
}
