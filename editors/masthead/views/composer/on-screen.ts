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

/** Where it is, or null if its tab or its view isn't open. */
export function spotOf(
  page: HTMLElement,
  part: NewPart,
  { line }: Unit,
): Spot | null {
  const frame = frameOf(page, part);
  if (!frame || !isThere(frame)) return null;
  if (line === null) {
    const inner = part.key.startsWith("file:")
      ? frame.querySelector(".mh-media")
      : part.key.startsWith("made:")
        ? frame.querySelector('[data-read="made"]')
        : null;
    const element = inner ?? frame;
    if (part.key.startsWith("made:")) {
      const range = element.ownerDocument.createRange();
      range.selectNodeContents(element);
      return { frame, element, boxes: [...range.getClientRects()] };
    }
    return { frame, element, boxes: [element.getBoundingClientRect()] };
  }
  const element = frame.querySelector(".mh-mirror")?.children.item(line);
  // The text is a moment ahead of what is known of it.
  if (!element) return null;
  const news = [...element.querySelectorAll(".mh-new, .mh-cut")];
  const boxes = news.flatMap((one) => [...one.getClientRects()]);
  return {
    frame,
    element,
    // What is gone at the end of a text leaves no mark.
    boxes: boxes.length > 0 ? boxes : [element.getBoundingClientRect()],
  };
}

/** Whether nothing lies on it, neither a bar nor a dialog. */
export function isInSight({ frame }: Spot, box: DOMRect): boolean {
  const x = (box.left + box.right) / 2;
  const y = (box.top + box.bottom) / 2;
  const { ownerDocument: page } = frame;
  if (x < 0 || y < 0) return false;
  const hit = page.elementFromPoint(x, y);
  return hit !== null && frame.contains(hit);
}
