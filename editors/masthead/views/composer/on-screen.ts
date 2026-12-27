/**
 * Where the new things of a post are on the page, and whether they can be seen.
 * The Composer names its parts in `data-read`, and a text has a line of its own
 * for each line in `InkField`.
 */
import type { NewPart } from "../../lib/what-is-new.js";
import type { Unit } from "./reading.js";

const named = (name: string, more: Record<string, string> = {}) =>
  Object.entries(more).reduce(
    (all, [key, value]) => `${all}[data-${key}="${CSS.escape(value)}"]`,
    `[data-read="${name}"]`,
  );

/** The frame around a part, if its tab is open. */
function frameOf(page: HTMLElement, part: NewPart): HTMLElement | null {
  const { key, channelId, isHidden } = part;
  const channel = channelId ?? "";
  const kind = key.slice(0, key.indexOf(":"));
  const selector = isHidden
    ? named("hidden", { part: key })
    : kind === "outside"
      ? named("outside", { part: key })
      : kind === "place" || kind === "made"
        ? named(kind === "made" ? "text" : "place", { channel })
        : kind === "file"
          ? named("media", { channel })
          : key === "body" || kind === "text"
            ? named("text", { field: key })
            : named(key);
  return page.querySelector<HTMLElement>(selector);
}

const isThere = (element: Element) => element.getClientRects().length > 0;

export interface Spot {
  frame: HTMLElement;
  element: Element;
  /** What of it has to be seen: a box for each line on the screen. */
  boxes: DOMRect[];
}

/** The name of words that were taken out, where the page shows them. */
export const goneName = ({ key }: NewPart, run: number) => `${key} ${run}`;

/**
 * Only what is inside the frame: spaces at the end of a line can reach far
 * beyond it, and nobody could ever see those.
 */
function within(frame: HTMLElement, boxes: Iterable<DOMRect>): DOMRect[] {
  const { left, right } = frame.getBoundingClientRect();
  return [...boxes].flatMap((box) => {
    const [from, to] = [Math.max(box.left, left), Math.min(box.right, right)];
    return to > from ? new DOMRect(from, box.top, to - from, box.height) : [];
  });
}

/**
 * Where to lead somebody. An image that hasn't loaded can't be seen, but there
 * it says so, or what to do.
 */
export function wayTo(page: HTMLElement, part: NewPart, unit: Unit) {
  const spot = spotOf(page, part, unit);
  if (spot || unit.line !== null || unit.run !== null) return spot;
  const frame = frameOf(page, part);
  if (!frame || !isThere(frame)) return null;
  const element = frame.querySelector(".mh-media") ?? frame;
  return { frame, element, boxes: [element.getBoundingClientRect()] };
}

/** Where it is, or null if its tab or its view isn't open. */
export function spotOf(
  page: HTMLElement,
  part: NewPart,
  { line, run }: Unit,
): Spot | null {
  const frame = frameOf(page, part);
  if (!frame || !isThere(frame)) return null;
  if (run !== null) {
    const name = CSS.escape(goneName(part, run));
    const element = frame.querySelector(`[data-gone="${name}"]`);
    if (!element) return null;
    return { frame, element, boxes: within(frame, element.getClientRects()) };
  }
  if (line === null) {
    const isFile = /^(?:file|outside):/.test(part.key);
    const inner = isFile
      ? frame.querySelector(".mh-media[data-seen]")
      : part.key.startsWith("made:")
        ? frame.querySelector('[data-read="made"]')
        : null;
    // It is still loading, or didn't load.
    if (isFile && !inner) return null;
    const element = inner ?? frame;
    if (part.key.startsWith("made:")) {
      const range = element.ownerDocument.createRange();
      range.selectNodeContents(element);
      return { frame, element, boxes: within(frame, range.getClientRects()) };
    }
    return { frame, element, boxes: [element.getBoundingClientRect()] };
  }
  const element = frame.querySelector(".mh-mirror")?.children.item(line);
  // The text is a moment ahead of what is known of it.
  if (!element) return null;
  const news = [...element.querySelectorAll(".mh-new, .mh-cut")];
  const boxes = within(
    frame,
    news.flatMap((one) => [...one.getClientRects()]),
  );
  return {
    frame,
    element,
    // What is gone at the end of a text leaves no mark.
    boxes: boxes.length > 0 ? boxes : [element.getBoundingClientRect()],
  };
}
