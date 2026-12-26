/**
 * What a person has had before their eyes, for whoever may only say yes to what
 * was on the screen. A line counts once all of it has stood there for a moment
 * with nothing on top of it.
 */

/** So long something has to stand still on the screen before it counts. */
const DWELL = 250;
/** How often to look. */
export const LOOK_EVERY = 120;

/** Whether nothing lies on it, neither a bar nor a dialog. */
function isInSight(frame: Element, box: DOMRect): boolean {
  const x = (box.left + box.right) / 2;
  const y = (box.top + box.bottom) / 2;
  if (x < 0 || y < 0) return false;
  const hit = frame.ownerDocument.elementFromPoint(x, y);
  return hit !== null && frame.contains(hit);
}

/** What was seen of each thing, box by box, where a box is a line of it. */
export class Sight<Key> {
  /** Since when each box has been in sight, or true if long enough. */
  private readonly boxes = new Map<Key, (number | true | null)[]>();

  /** Looks once, at `now`. Ends in whether all of it has been seen. */
  look(
    key: Key,
    frame: Element,
    boxes: readonly DOMRect[],
    now: number,
  ): boolean {
    const before = this.boxes.get(key) ?? [];
    // After a change of the width, the lines break elsewhere.
    const isSame = before.length === boxes.length;
    const after = boxes.map((box, index) => {
      const since = isSame ? before[index] : null;
      if (since === true) return true;
      if (!isInSight(frame, box)) return null;
      return since !== null && now - since >= DWELL ? true : (since ?? now);
    });
    this.boxes.set(key, after);
    return after.every((box) => box === true);
  }

  /** Those that haven't been seen, or all of them if none is left. */
  unseen(key: Key, boxes: readonly DOMRect[]): readonly DOMRect[] {
    const before = this.boxes.get(key) ?? [];
    if (before.length !== boxes.length) return boxes;
    const left = boxes.filter((_, index) => before[index] !== true);
    return left.length > 0 ? left : boxes;
  }
}

/** Bars that stay in their place while the rest scrolls below them. */
const ABOVE = ".mh-top";
const BELOW = ".mh-review-bar, .mh-read-bar";

/** What of a part that scrolls isn't under one of its bars. */
function clearIn(scroller: HTMLElement): { top: number; bottom: number } {
  const { top, bottom } = scroller.getBoundingClientRect();
  const heightOf = (selector: string) => {
    const bar = scroller.querySelector(selector);
    const isStuck = bar && getComputedStyle(bar).position === "sticky";
    return isStuck ? bar.getBoundingClientRect().height : 0;
  };
  return { top: top + heightOf(ABOVE), bottom: bottom - heightOf(BELOW) };
}

const canScroll = (element: HTMLElement) =>
  element.scrollHeight > element.clientHeight + 1 &&
  /auto|scroll/.test(getComputedStyle(element).overflowY);

/** Room between the bars and what stands below them. */
const SPACE = 12;

/** So many frames without a move, and the browser has stopped. */
const STILL = 6;
/** So often it goes on after something has stopped it. */
const AGAIN = 3;
const BY_HAND = ["wheel", "touchstart", "pointerdown", "keydown"];

/**
 * Scrolls until the first of the boxes is clear of all bars, and in the middle
 * if there is room for all of them.
 */
export function scrollToBoxes(
  element: Element,
  boxes: readonly DOMRect[],
  behavior: ScrollBehavior,
) {
  const topNow = () => element.getBoundingClientRect().top;
  const first = Math.min(...boxes.map(({ top }) => top)) - topNow();
  const last = Math.max(...boxes.map(({ bottom }) => bottom)) - topNow();
  /** How far it is from where it should be, as everything stands now. */
  const leftIn = (scroller: HTMLElement) => {
    const { top, bottom } = clearIn(scroller);
    const [height, room] = [last - first, bottom - top];
    // What is long is read from its start.
    const start = height < room / 2 ? top + (room - height) / 2 : top + SPACE;
    return topNow() + first - start;
  };
  let next = element.parentElement;
  for (; next; next = next.parentElement) {
    if (!canScroll(next)) continue;
    const isLast = next.matches(".mh-scroll, dialog");
    next.scrollBy({
      top: leftIn(next),
      behavior: isLast ? behavior : "instant",
    });
    if (isLast) return follow(next, leftIn, behavior);
  }
}

/**
 * A bar that comes in on the way changes the room, and the browser stops where
 * it is. So it goes on from there, unless the person scrolls by hand.
 */
function follow(
  scroller: HTMLElement,
  leftIn: (scroller: HTMLElement) => number,
  behavior: ScrollBehavior,
) {
  const over = new AbortController();
  for (const name of BY_HAND) {
    scroller.ownerDocument.addEventListener(name, () => over.abort(), {
      signal: over.signal,
      capture: true,
      passive: true,
    });
  }
  let [before, still, tries] = [scroller.scrollTop, 0, 0];
  const look = () => {
    if (over.signal.aborted) return;
    const { scrollTop, clientHeight, scrollHeight } = scroller;
    still = scrollTop === before ? still + 1 : 0;
    before = scrollTop;
    if (still < STILL) return void requestAnimationFrame(look);
    const left = leftIn(scroller);
    const isAtEnd =
      left > 0 ? scrollTop + clientHeight >= scrollHeight - 1 : scrollTop <= 0;
    if (Math.abs(left) <= 2 || isAtEnd || tries++ >= AGAIN) return over.abort();
    scroller.scrollBy({ top: left, behavior });
    still = 0;
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}
