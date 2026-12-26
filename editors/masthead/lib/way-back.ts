/** What Undo does after a post was moved in the plan. */
import { slotAt } from "../../../lib/slots.js";
import type { PostDoc, Ready, SlotChoice } from "./newsroom.js";
import { slotOf, titleOf } from "./standing.js";

export interface PlanMove {
  /** The post as it was before. */
  before: PostDoc;
  /** Where it was put, or null if its slot was taken away. */
  to: number | null;
  /** When that was. */
  movedAt: number;
}

export type WayBack =
  | { kind: "schedule"; slot: SlotChoice }
  /** It had no slot, or one that had passed. */
  | { kind: "unschedule" }
  /** There is no way back, and this is why. */
  | { kind: "stay"; why: string };

export function wayBack(
  { before, to, movedAt }: PlanMove,
  { posts, publication }: Pick<Ready, "posts" | "publication">,
  now: number,
): WayBack {
  const post = posts.find(({ id }) => id === before.id) ?? before;
  const title = `“${titleOf(post)}”`;
  if (slotOf(post.state) !== to) {
    const why = `Somebody has moved ${title} since, so it stays where it is.`;
    return { kind: "stay", why };
  }
  const at = slotOf(before.state);
  if (at === null || at <= movedAt) return { kind: "unschedule" };
  if (at <= now) {
    const why =
      to === null
        ? `The slot has passed meanwhile, so ${title} still has none. Give it another one.`
        : `The old slot has passed meanwhile, so ${title} keeps the new one.`;
    return { kind: "stay", why };
  }
  const { slots, timezone } = publication.state;
  const slotId = slotAt(slots, timezone ?? "UTC", new Date(at));
  return { kind: "schedule", slot: { at: new Date(at), slotId } };
}

/** Why two posts can't trade back their slots, or null if they can. */
export function whyNoSwapBack(
  { at, otherAt }: { at: number | null; otherAt: number | null },
  now: number,
): string | null {
  const isOver = [at, otherAt].some((slot) => slot !== null && slot <= now);
  return isOver
    ? "One of the two slots has passed meanwhile, so both posts stay where they are."
    : null;
}
