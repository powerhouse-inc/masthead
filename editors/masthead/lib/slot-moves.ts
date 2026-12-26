/**
 * What becomes of planned posts when the weekly slots fall at other times: after
 * a change of the time zone, or of a slot. They stay, or they move along.
 */
import { slotTimes } from "../../../lib/slots.js";
import { aheadOf, inOrder, isOpen, type Line } from "./consequences.js";
import type { PostDoc, SlotChoice } from "./newsroom.js";
import type { Room } from "./room.js";

/** Whether one of the weekly slots falls on this moment. */
function isSlot({ publication: { slots, timezone } }: Room, at: number) {
  const [from, to] = [new Date(at), new Date(at + 1)];
  return slotTimes(slots, timezone ?? "UTC", from, to).length > 0;
}

/** The planned posts that sit in a slot today, and wouldn't afterwards. */
export function offSlot(
  posts: readonly PostDoc[],
  before: Room,
  afterwards: Room,
  now: number,
): Line[] {
  const lines = posts.flatMap((post): Line[] => {
    const { state } = post;
    const at = aheadOf(state, before);
    if (!isOpen(state) || state.status === "PUBLISHING") return [];
    if (at === null || at <= now) return [];
    if (!isSlot(before, at) || isSlot(afterwards, at)) return [];
    const name = before.times.when(at, now);
    const then = afterwards.times.when(at, now);
    const text =
      name === then
        ? "Keeps its time, outside of any slot."
        : `Keeps its moment, which is ${then} then. That isn’t a slot.`;
    return [{ post, at, text }];
  });
  return inOrder(lines);
}

export interface Move {
  postId: string;
  was: number;
  slot: Required<SlotChoice>;
}

const WEEK = 7 * 24 * 60 * 60_000;
/** Day 0 is a Thursday. Weeks start on Monday. */
const weekOf = (day: number) => Math.floor((day + 3) / 7);

/**
 * Where the posts would go if each stayed in its slot: to the time at which the
 * slot falls in the same week. Make the moves in this order, one after another,
 * and none lands on a post that is still to be moved.
 */
export function movesAlong(
  lines: readonly Line[],
  before: Room,
  afterwards: Room,
  now: number,
): { moves: Move[]; tooLate: Line[] } {
  const { slots, timezone } = afterwards.publication;
  const moves: Move[] = [];
  const tooLate: Line[] = [];
  for (const line of lines) {
    const { post, at } = line;
    const slotId = post.state.schedule?.slotId;
    if (at === null || slotId == null) continue;
    const week = weekOf(before.times.day(at));
    const next = slotTimes(
      slots.filter(({ id }) => id === slotId),
      timezone ?? "UTC",
      new Date(at - WEEK),
      new Date(at + WEEK),
    ).find((time) => weekOf(afterwards.times.day(time.at.getTime())) === week);
    if (!next) continue;
    if (next.at.getTime() <= now) tooLate.push(line);
    else moves.push({ postId: post.id, was: at, slot: next });
  }
  const isLater = moves.some(({ was, slot }) => slot.at.getTime() > was);
  const order = isLater ? -1 : 1;
  return {
    moves: moves.sort((one, other) => order * (one.was - other.was)),
    tooLate,
  };
}
