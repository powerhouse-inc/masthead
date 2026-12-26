/** Moving a post in the plan: where it can go, what comes of it, and why not. */
import { nextFreeSlots, slotTimes, type SlotTime } from "../../../lib/slots.js";
import { can } from "../../../lib/roles.js";
import { heldTime } from "./calendar.js";
import type { Arrow, MoveRules, Target } from "./moving.js";
import type { PostDoc, PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { wouldSay } from "./said.js";
import { slotOf, titleOf } from "./standing.js";
import { capital, DAY } from "./time.js";

/** The place of the posts without a slot. All others are the time of a slot. */
export const NO_SLOT = "none";
export const keyOf = (at: number): string => String(at);
export const timeOf = (key: string): number | null =>
  key === NO_SLOT ? null : Number(key);

/** What a drop does. The screen carries it out. */
export type SlotMove =
  | { kind: "stay" }
  | { kind: "take"; at: number; slotId: string }
  | { kind: "swap"; other: PostDoc }
  | { kind: "leave" };

const FROZEN: Partial<Record<PostState["status"], string>> = {
  PUBLISHING: "is going out, so it can’t be moved any more.",
  PUBLISHED: "is out, so it can’t be moved any more.",
  ARCHIVED: "was put away. Take it back first, and then give it a slot.",
};

export const OFFLINE =
  "You are offline. You can move posts once the connection is back.";

/** Why this person can't move the post at this moment, or null if they can. */
export function whyFixed(
  post: PostDoc | undefined,
  { me }: Room,
  isOnline: boolean,
): string | null {
  if (!post) return "This post isn’t there any more.";
  const frozen = FROZEN[post.state.status];
  if (frozen !== undefined) return `“${titleOf(post)}” ${frozen}`;
  if (!can(me.role, "schedule", false)) {
    return "Editors and admins choose the slot.";
  }
  return isOnline ? null : OFFLINE;
}

export type SlotRules = Omit<MoveRules, "drop"> & {
  /** What dropping it there would do. Null if that isn't possible. */
  moveTo(id: string, key: string): SlotMove | null;
};

/** So far to both sides, a slot that comes back every week is found for sure. */
const REACH = 8 * DAY;

export function slotRules(
  posts: readonly PostDoc[],
  room: Room,
  now: number,
  isOnline: boolean,
): SlotRules {
  const { times, publication } = room;
  const { slots } = publication;
  const zone = publication.timezone ?? "UTC";
  const byId = new Map(posts.map((post) => [post.id, post]));
  const taken = new Map<number, PostDoc[]>();
  for (const post of posts) {
    const at = heldTime(post.state);
    if (at !== null) taken.set(at, [...(taken.get(at) ?? []), post]);
  }

  const between = (from: number, to: number): SlotTime[] =>
    from < to ? slotTimes(slots, zone, new Date(from), new Date(to)) : [];
  const slotAt = (at: number) => between(at, at + 1).at(0);
  const placeOf = (at: number) => capital(times.when(at, now));

  /** What it would do, or why not. */
  function look(post: PostDoc, at: number): SlotMove | string {
    const mine = slotOf(post.state);
    if (mine === at && at > now) return { kind: "stay" };
    if (at <= now) return "This time has passed.";
    const slot = slotAt(at);
    if (!slot) return "There is no slot at this time.";
    const others = (taken.get(at) ?? []).filter(({ id }) => id !== post.id);
    if (others.length === 0) return { kind: "take", at, slotId: slot.slotId };
    if (others.length > 1) {
      return `${others.length} posts have this time already. Move one of them first.`;
    }
    const [other] = others;
    const fixed = whyFixed(other, room, isOnline);
    if (fixed !== null) return fixed;
    if (mine !== null && mine <= now) {
      return `Its own slot has passed, so “${titleOf(other)}” can’t have it. Choose a free one.`;
    }
    return { kind: "swap", other };
  }

  function says(post: PostDoc, at: number, move: SlotMove): string {
    if (move.kind === "stay") return "It is there now.";
    const then = wouldSay(post, at, room);
    if (move.kind !== "swap") return then;
    const title = `“${titleOf(move.other)}”`;
    const mine = slotOf(post.state);
    return mine === null
      ? `${then} ${title} loses this slot and has none then.`
      : `${then} ${title} gets ${times.when(mine, now)}.`;
  }

  function target(id: string, key: string): Target | null {
    const post = byId.get(id);
    const at = timeOf(key);
    if (!post) return null;
    if (at === null) {
      const before = slotOf(post.state);
      return {
        key,
        verb: "Take it off",
        place: "No slot",
        says:
          before === null
            ? "It has none now."
            : "It doesn’t go out until it gets another slot.",
        why: null,
        isHome: before === null,
      };
    }
    if (Number.isNaN(at)) return null;
    const move = look(post, at);
    const place = placeOf(at);
    if (typeof move === "string") {
      return { key, verb: "", place, says: "", why: move };
    }
    const verb =
      move.kind === "swap"
        ? slotOf(post.state) === null
          ? "Take this slot"
          : "Swap"
        : "Put it here";
    return {
      key,
      verb,
      place,
      says: says(post, at, move),
      why: null,
      isHome: move.kind === "stay",
      other:
        move.kind === "swap"
          ? { id: move.other.id, name: titleOf(move.other) }
          : undefined,
    };
  }

  /** The slot next to a time, in the order of time. */
  function beside(from: number, step: 1 | -1): number | null {
    const found =
      step === 1
        ? between(Math.max(from, now) + 1, Math.max(from, now) + REACH).at(0)
        : between(Math.max(now + 1, from - REACH), from).at(-1);
    return found?.at.getTime() ?? null;
  }
  /** The slot nearest to the same time a week before or after. */
  function weekFrom(from: number, step: 1 | -1): number | null {
    const wanted = from + step * 7 * DAY;
    const near = between(Math.max(now + 1, wanted - 3 * DAY), wanted + 3 * DAY);
    const distance = ({ at }: SlotTime) => Math.abs(at.getTime() - wanted);
    return near.length === 0
      ? null
      : near
          .reduce((best, one) => (distance(one) < distance(best) ? one : best))
          .at.getTime();
  }

  function startOf(id: string): string | null {
    const post = byId.get(id);
    const mine = post ? slotOf(post.state) : null;
    if (mine !== null && mine > now) return keyOf(mine);
    const used = [...taken.keys()].map((at) => new Date(at));
    const from = new Date(now + 1);
    const free = nextFreeSlots(slots, zone, used, from, 1).at(0);
    const first = free ? free.at.getTime() : beside(now, 1);
    return first === null ? null : keyOf(first);
  }

  function nameOf(id: string): string {
    const post = byId.get(id);
    return post ? titleOf(post) : "This post";
  }

  return {
    nameOf,
    news(id, key, before) {
      const now = target(id, key);
      // Such as that the time has passed. What was there may be going out.
      if (now === null || now.why !== null) return null;
      const [was, is] = [before?.other, now.other];
      if (before === null || before.why !== null || is?.id === was?.id) {
        return "This has just changed.";
      }
      return is
        ? `“${is.name}” has just taken this slot.`
        : `“${was?.name}” has just left this slot.`;
    },
    whyNot: (id) => whyFixed(byId.get(id), room, isOnline),
    paused: isOnline ? null : OFFLINE,
    nowhere:
      "There is no slot to move it to. An admin sets the weekly slots in the settings.",
    startOf,
    next(id, from, arrow: Arrow) {
      const at = timeOf(from);
      if (at === null) return startOf(id);
      const step = arrow === "right" || arrow === "down" ? 1 : -1;
      const isWeek = arrow === "up" || arrow === "down";
      const found = isWeek ? weekFrom(at, step) : beside(at, step);
      return found === null ? null : keyOf(found);
    },
    aside(id) {
      const post = byId.get(id);
      if (!post || slotOf(post.state) === null) return null;
      return { key: NO_SLOT, label: "No slot" };
    },
    target,
    moveTo(id, key) {
      const post = byId.get(id);
      const at = timeOf(key);
      if (!post || whyFixed(post, room, isOnline) !== null) return null;
      if (at === null) {
        return { kind: slotOf(post.state) === null ? "stay" : "leave" };
      }
      const move = look(post, at);
      return typeof move === "string" ? null : move;
    },
  };
}
