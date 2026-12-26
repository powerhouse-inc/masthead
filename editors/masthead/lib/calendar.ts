/** What the calendar shows on each day: slots, posts and their teasers. */
import { waitsForLink } from "../../../lib/deliveries.js";
import { slotTimes } from "../../../lib/slots.js";
import type { Delivery, PostDoc, PostState, Slot } from "./newsroom.js";
import { placesOf } from "./places.js";
import { needsSlot } from "./plan-look.js";
import type { Room } from "./room.js";
import { isLate, upcoming, type Upcoming } from "./runsheet.js";
import { goesOut, isApproved, missedSlotOf, slotOf } from "./standing.js";
import { DAY, MINUTE, type Times } from "./time.js";
import { startOf, type Day } from "./weeks.js";

/** Places that get a post at the same time, later than the first ones. */
export interface Following {
  /**
   * Null as long as nobody knows, because they wait for a link, or for a main
   * post that is late.
   */
  at: number | null;
  waitsForLink: boolean;
  channels: string[];
  /**
   * If they went out much later than planned: until when. Somebody may have
   * noted it only then, so they may have been out before.
   */
  outBy: number | null;
}

/** Teasers on another day than their main post. */
export interface Teasers extends Pick<Following, "channels" | "outBy"> {
  post: PostDoc;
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

const minuteOf = (at: number) => Math.floor(at / MINUTE) * MINUTE;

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
  return minuteOf(Date.parse(publishingStartedAt));
}

/**
 * When each place gets it: what is still to come as `upcoming` has it, and what
 * was sent at the time it was planned for. The time in a delivery is that of the
 * note, and a person may write that hours later.
 */
interface Time extends Upcoming {
  outBy?: number;
}
function timesOf(post: PostDoc, room: Room): Time[] {
  const { state } = post;
  const coming = upcoming(post, room);
  if (!state.publishingStartedAt) return coming;
  const started = Date.parse(state.publishingStartedAt);
  const deliveryOf = (id: string | undefined) =>
    state.deliveries.find(({ channelId }) => channelId === id);
  const main = state.destinations.find(({ role }) => role === "MAIN");
  const sent = deliveryOf(main?.channelId);
  const linked = sent?.status === "SENT" ? Date.parse(sent.at) : started;
  return placesOf(state).flatMap((place): Time[] => {
    const { channelId, delayMinutes } = place;
    const next = coming.find((one) => one.channelId === channelId);
    if (next) return [next];
    const delivery = deliveryOf(channelId);
    // Left out, or waiting for a link that never comes.
    if (!delivery || NEVER_SENT.has(delivery.status)) return [];
    const from = waitsForLink(place, room.moduleOf) ? linked : started;
    const at = from + delayMinutes * MINUTE;
    const noted = Date.parse(delivery.at);
    const isLater = delivery.status === "SENT" && noted - at > ON_TIME;
    return [{ channelId, at, outBy: isLater ? noted : undefined }];
  });
}
/** The server looks every few seconds, and may have to try more than once. */
const ON_TIME = 5 * MINUTE;
const NEVER_SENT = new Set<Delivery["status"]>([
  "SKIPPED",
  "WAITING",
  "QUEUED",
]);

/**
 * When the places after the first get it, or got it. The delays count from when
 * the post goes out, so for one that is late or needs another slot nobody knows.
 */
export function followingOf(
  post: PostDoc,
  room: Room,
  now: number,
): Following[] {
  const { publishingStartedAt } = post.state;
  const slot = slotOf(post.state);
  const start = publishingStartedAt ? Date.parse(publishingStartedAt) : slot;
  const isUnknown =
    !publishingStartedAt &&
    slot !== null &&
    slot <= now &&
    (isLate(slot, now) || needsSlot(post.state, room, now));
  const found = new Map<number | null, Following>();
  for (const { channelId, at: exact, outBy = null } of timesOf(post, room)) {
    const planned = exact === null ? null : minuteOf(exact);
    if (planned !== null && start !== null && planned <= minuteOf(start)) {
      continue;
    }
    const at = isUnknown ? null : planned;
    const waits = planned === null && !isUnknown;
    const same = found.get(at) ?? {
      at,
      waitsForLink: waits,
      channels: [],
      outBy: null,
    };
    found.set(at, {
      ...same,
      channels: [...same.channels, channelId],
      outBy: outBy === null ? same.outBy : Math.max(outBy, same.outBy ?? 0),
    });
  }
  return [...found.values()].sort(
    (one, other) => (one.at ?? Infinity) - (other.at ?? Infinity),
  );
}

/** A moment, with the day only if that isn't the one of `base`. */
export function dayAndClock(
  at: number,
  base: number | null,
  times: Times,
): string {
  const away = base === null ? 0 : Math.abs(times.day(at) - times.day(base));
  const clock = times.clockName(at);
  if (away === 0) return clock;
  return away < 7
    ? `${times.weekday(at)} ${clock}`
    : `${times.fullDay(at)}, ${clock}`;
}

/** When places get the post, or got it, in a few words. `slot` is the post's. */
export function whenOf(
  { at, waitsForLink: waits, outBy }: Following,
  slot: number | null,
  times: Times,
): string {
  if (outBy !== null) return `by ${dayAndClock(outBy, slot, times)}`;
  if (at !== null) return dayAndClock(at, slot, times);
  return waits ? "after the link" : "later";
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
    for (const follows of followingOf(post, room, now)) {
      const { at: later, channels, outBy } = follows;
      if (!isShown(later) || times.day(later) === times.day(at)) continue;
      spotAt(later).teasers.push({ post, channels, outBy });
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

/**
 * How many slots are free on those days, for whoever isn't looking at them. Null
 * if they are over or have no slots.
 */
export function freeSlotsIn(
  posts: readonly PostDoc[],
  room: Room,
  now: number,
  period: { from: Day; to: Day },
): number | null {
  const isOver = startOf(room.times, period.to) <= now;
  if (isOver || room.publication.slots.length === 0) return null;
  return outlookOf(daysOf(posts, room, now, period), room).free;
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
