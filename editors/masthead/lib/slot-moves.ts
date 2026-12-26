/**
 * What the page says of planned posts when the weekly slots fall at other times:
 * after a change of the time zone, or of a slot. `replanned` works it out, for
 * the server as well. This puts it into words.
 */
import {
  replanned,
  type Clock,
  type Fate,
  type PlannedPost,
} from "../../../lib/replan.js";
import { slotTimes } from "../../../lib/slots.js";
import { inboxQuestion } from "./audience.js";
import { aheadOf, inOrder, isOpen, type Line } from "./consequences.js";
import type { PostDoc, PublicationState, SeenPost } from "./newsroom.js";
import type { Room } from "./room.js";
import { titleOf } from "./standing.js";

export const clockOf = ({ slots, timezone }: PublicationState): Clock => ({
  slots,
  timezone: timezone ?? "UTC",
});

interface Planned {
  posts: PlannedPost[];
  /** The times of all others, which nobody can move to. */
  taken: { id: string; at: number }[];
}

/** The posts that have a time ahead of them, and what is taken besides. */
export function plannedIn(
  all: readonly PostDoc[],
  room: Pick<Room, "rules">,
  now: number,
): Planned {
  const found: Planned = { posts: [], taken: [] };
  for (const { id, state } of all) {
    const { schedule, status } = state;
    if (!schedule || status === "ARCHIVED") continue;
    const at = Date.parse(schedule.slotAt);
    const isPlanned =
      isOpen(state) &&
      status !== "PUBLISHING" &&
      aheadOf(state, room) !== null &&
      at > now;
    if (isPlanned) {
      found.posts.push({ id, at, slotId: schedule.slotId ?? null });
    } else found.taken.push({ id, at });
  }
  return found;
}

export interface MoveLine extends Line {
  /** The new time, or null if it stays. */
  to: number | null;
}

export interface SlotChange {
  /** What happens to each post if none moves. */
  stay: Line[];
  /** The same if they move along with their slots. */
  along: MoveLine[];
  canMove: number;
  /** What `replan` wants to know. */
  seen: SeenPost[];
}

export function slotChange(
  all: readonly PostDoc[],
  before: Room,
  afterwards: Room,
  now: number,
): SlotChange {
  const [old, next] = [before, afterwards].map(({ publication }) =>
    clockOf(publication),
  );
  const { posts, taken } = plannedIn(all, before, now);
  const postOf = (id: string) => all.find((post) => post.id === id)!;
  const isOther = (at: number) =>
    before.times.when(at, now) !== afterwards.times.when(at, now);
  const fates = replanned(posts, old, next, now, taken).filter(
    // On a clock that shows the same, a post without a slot is left alone.
    ({ from, stays }) => stays !== "no-slot" || isOther(from),
  );

  /** Where a post is if it stays, as a whole sentence. */
  function staysAt({ from, stays }: Fate): string {
    const slot = slotTimes(
      next.slots,
      next.timezone,
      new Date(from),
      new Date(from + 1),
    ).at(0);
    const { city, when } = afterwards.times;
    const name = afterwards.publication.slots.find(
      ({ id }) => id === slot?.slotId,
    )?.label;
    const takes = slot
      ? `takes the slot${name ? ` “${name}”` : ""} there`
      : null;
    if (isOther(from)) {
      const where = `at this moment: ${when(from, now)} in ${city}.`;
      if (takes) return `${where} It ${takes}.`;
      return stays === "no-slot"
        ? where
        : `${where} That isn’t its slot any more.`;
    }
    const time = before.times.clock(from);
    return takes
      ? `at ${time}, and ${takes}.`
      : `at ${time}, outside of its slot.`;
  }

  function whyNot(fate: Fate): string {
    const stays = `It stays ${staysAt(fate)}`;
    switch (fate.stays) {
      case "past":
        return `Can’t move along: its new time is over already. ${stays}`;
      case "gone":
        return `Can’t move along: its slot doesn’t fall in that week. ${stays}`;
      case "taken": {
        const title = titleOf(postOf(fate.blockedBy ?? ""));
        return `Can’t move along: “${title}” is at its new time and stays. ${stays}`;
      }
      default:
        return `Has no slot to follow. ${stays}`;
    }
  }

  const alongText = (fate: Fate): string => {
    const { to } = fate;
    if (to === null) return whyNot(fate);
    // An approved newsletter goes out by itself then.
    const { state } = postOf(fate.id);
    const step = { is: "plan", at: to } as const;
    const email = inboxQuestion(state, afterwards, now, step)?.says[0];
    const more = email === undefined ? "" : ` ${email}`;
    if (old.timezone === next.timezone) {
      return `Moves along with its slot.${more}`;
    }
    const { clock, city } = afterwards.times;
    return `${clock(to)} in ${city} then, in its slot.${more}`;
  };
  return {
    stay: inOrder(
      fates.map((fate) => ({
        post: postOf(fate.id),
        at: fate.from,
        text: `Stays ${staysAt(fate)}`,
      })),
    ),
    along: inOrder(
      fates.map((fate) => ({
        post: postOf(fate.id),
        at: fate.from,
        to: fate.to,
        text: alongText(fate),
      })),
    ),
    canMove: fates.filter(({ to }) => to !== null).length,
    seen: seenIn(fates),
  };
}

/** Those in a slot that the change concerns. */
export const seenIn = (fates: readonly Fate[]): SeenPost[] =>
  fates
    .filter(({ stays }) => stays !== "no-slot")
    .map(({ id, from, to }) => ({
      postId: id,
      at: new Date(from),
      to: to === null ? null : new Date(to),
    }));
