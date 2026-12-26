/**
 * Where a person can do something about a problem: a place's tab, a part of it,
 * or a field that all places share. It is one word, so that a button can hand it
 * on without knowing more: `x`, `x#media` or `#slug`.
 */
import type { Spot } from "./advice.js";

export type Goal = string | null;

/** What a goal leads to. A field that all places share is on the first tab. */
export type GoalPart =
  | "title"
  | "excerpt"
  | "tags"
  | "slug"
  | "text"
  | "media"
  | "alt";

const SHARED: Partial<Record<Spot, GoalPart>> = {
  title: "title",
  summary: "excerpt",
  tags: "tags",
  address: "slug",
};

export function goalAt(channelId: string | null, spot: Spot | "alt"): Goal {
  const shared = spot === "alt" ? undefined : SHARED[spot];
  if (shared) return `#${shared}`;
  if (channelId === null) return null;
  return spot === "place" ? channelId : `${channelId}#${spot}`;
}

export function readGoal(goal: Goal): {
  channelId: string | null;
  /** Null for the tab itself. */
  part: GoalPart | null;
} {
  if (goal === null) return { channelId: null, part: "title" };
  const at = goal.lastIndexOf("#");
  if (at < 0) return { channelId: goal, part: null };
  return {
    channelId: goal.slice(0, at) || null,
    part: goal.slice(at + 1) as GoalPart,
  };
}

/**
 * The part of the page that `data-read` names, and what to do in it first. The
 * next one is for where there is none of the first: a button beside a text must
 * never get the keyboard instead of it.
 */
const TARGETS: Record<GoalPart, string | readonly string[]> = {
  title: '[data-read="title"] textarea',
  excerpt: '[data-read="excerpt"] textarea',
  tags: '[data-read="tags"] textarea',
  slug: '[data-read="slug"] textarea',
  text: [
    '[data-read="text"] textarea',
    '[data-read="text"] button:not(:disabled)',
  ],
  alt: '[data-read="media"] textarea',
  media: '[data-read="media"] button',
};

/** What to do first in a part of the page, or null while it isn't on the screen. */
export function targetOf(page: ParentNode, part: GoalPart): HTMLElement | null {
  const isShown = (one: HTMLElement) => one.getClientRects().length > 0;
  for (const target of [TARGETS[part]].flat()) {
    const found = [...page.querySelectorAll<HTMLElement>(target)].find(isShown);
    if (found) return found;
  }
  return null;
}

/** Frames to wait for another tab. */
export const PATIENCE = 60;

/** Puts the keyboard there, once the tab is open. */
export function focusAt(
  page: HTMLElement,
  part: GoalPart,
  channelId: string | null,
) {
  let left = PATIENCE;
  const look = () => {
    const element = targetOf(page, part);
    const frame = element?.closest<HTMLElement>("[data-channel]");
    const isOpen =
      !frame || channelId === null || frame.dataset.channel === channelId;
    if (element && isOpen) {
      element.scrollIntoView({ block: "center" });
      return element.focus({ preventScroll: true });
    }
    if (left-- > 0) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}
