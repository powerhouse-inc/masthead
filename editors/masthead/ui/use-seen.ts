/**
 * For a text that somebody reads from top to bottom before they say yes: whether
 * everything new in it has been on their screen, and the way to what hasn't.
 */
import { useCallback, useEffect, useState, type RefObject } from "react";
import { isCalm } from "../lib/use-place.js";
import { LOOK_EVERY, scrollToBoxes, Sight } from "./in-sight.js";

/**
 * Whatever has to be seen has a name in `data-see`, which says all that is new
 * about it: see `InkText`, and `new-lines.ts` for the lines of a text. What was
 * read counts as long as it is still that, and still there.
 */
const NEW = "[data-see]";

interface Thing {
  key: string;
  element: Element;
  /** One for each line of it on the screen, in all elements of that name. */
  boxes: DOMRect[];
  /** An image that isn't there can't be seen, and so can't be approved. */
  isMissing: boolean;
}

function newIn(container: HTMLElement): Thing[] {
  const things = new Map<string, Thing>();
  for (const one of container.querySelectorAll<HTMLElement>(NEW)) {
    const key = one.dataset.see!;
    const file = one.querySelector(".mh-media");
    const element = file ?? one;
    const none = { boxes: [], isMissing: false };
    const thing: Thing = things.get(key) ?? { key, element, ...none };
    things.set(key, thing);
    if (file && !file.matches("[data-seen]")) thing.isMissing = true;
    const boxes = [...element.getClientRects()];
    thing.boxes.push(
      ...boxes.filter(({ width, height }) => width > 1 && height > 1),
    );
  }
  return [...things.values()];
}

/** So long after the last of it, a press can approve. */
const CALM = 1000;

/** True at once, and false only after a moment, so no press too many counts. */
export function useSlowToEnd(isOn: boolean): boolean {
  const [held, hold] = useState(isOn);
  if (isOn && !held) hold(true);
  useEffect(() => {
    if (isOn) return;
    const timer = setTimeout(() => hold(false), CALM);
    return () => clearTimeout(timer);
  }, [isOn]);
  return isOn || held;
}

/** What of a text has been on the screen, by the names of its things. */
export class SeenThings {
  private readonly done = new Set<string>();
  readonly sight = new Sight<string>();

  /** What is there now and hasn't been seen, whenever it came in. */
  leftIn(container: HTMLElement | null): Thing[] {
    const all = container ? newIn(container) : [];
    return all.filter(({ key }) => !this.done.has(key));
  }
  /** Looks once, at `now`. */
  look(container: HTMLElement, now: number) {
    for (const { key, boxes, isMissing } of this.leftIn(container)) {
      if (!isMissing && this.sight.look(key, container, boxes, now)) {
        this.done.add(key);
      }
    }
  }
  /** For the moment of a press: what was measured before may be another text. */
  isAllSeen = (container: HTMLElement | null) =>
    container !== null && this.leftIn(container).length === 0;
}

export function useSeen(
  container: RefObject<HTMLElement | null>,
  isOn: boolean,
): {
  /** Something new hasn't been on the screen. */
  isLeft: boolean;
  /** Shows the first of it. False if there is none. */
  goOn: () => boolean;
  /** Whether all that is there at this moment has been on the screen. */
  isAllSeen: () => boolean;
} {
  const [isLeft, setLeft] = useState(true);
  const [seen] = useState(() => new SeenThings());
  useEffect(() => {
    if (!isOn) return;
    const look = () => {
      const frame = container.current;
      if (!frame || frame.ownerDocument.hidden) return;
      // Not drawn at all, such as in a tab that is closed.
      if (frame.getClientRects().length === 0) return;
      seen.look(frame, performance.now());
      setLeft(!seen.isAllSeen(frame));
    };
    const timer = setInterval(look, LOOK_EVERY);
    return () => clearInterval(timer);
  }, [container, isOn, seen]);
  const isAllSeen = useCallback(
    () => seen.isAllSeen(container.current),
    [container, seen],
  );
  const goOn = useCallback(() => {
    const left = seen.leftIn(container.current);
    const first = left.find(({ boxes }) => boxes.length > 0);
    if (!first) return false;
    const { sight } = seen;
    const boxes = sight.unseen(first.key, first.boxes);
    scrollToBoxes(first.element, boxes, isCalm() ? "auto" : "smooth");
    return true;
  }, [container, seen]);
  return { isLeft: useSlowToEnd(isLeft && isOn), goOn, isAllSeen };
}
