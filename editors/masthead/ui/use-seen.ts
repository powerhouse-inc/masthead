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

export function useSeen(
  container: RefObject<HTMLElement | null>,
  isOn: boolean,
): {
  /** Something new hasn't been on the screen. */
  isLeft: boolean;
  /** Shows the first of it. False if there is none. */
  goOn: () => boolean;
} {
  const [isLeft, setLeft] = useState(true);
  const [seen] = useState(() => ({
    sight: new Sight<string>(),
    done: new Set<string>(),
  }));
  const leftIn = useCallback(() => {
    const { done } = seen;
    const all = container.current ? newIn(container.current) : [];
    return all.filter(({ key }) => !done.has(key));
  }, [container, seen]);
  useEffect(() => {
    if (!isOn) return;
    const look = () => {
      const frame = container.current;
      if (!frame || frame.ownerDocument.hidden) return;
      // Not drawn at all, such as in a tab that is closed.
      if (frame.getClientRects().length === 0) return;
      const { sight, done } = seen;
      const now = performance.now();
      const left = leftIn();
      for (const { key, boxes, isMissing } of left) {
        if (!isMissing && sight.look(key, frame, boxes, now)) done.add(key);
      }
      setLeft(left.some(({ key }) => !done.has(key)));
    };
    const timer = setInterval(look, LOOK_EVERY);
    return () => clearInterval(timer);
  }, [container, isOn, leftIn, seen]);
  const goOn = useCallback(() => {
    const first = leftIn().find(({ boxes }) => boxes.length > 0);
    if (!first) return false;
    const { sight } = seen;
    const boxes = sight.unseen(first.key, first.boxes);
    scrollToBoxes(first.element, boxes, isCalm() ? "auto" : "smooth");
    return true;
  }, [leftIn, seen]);
  return { isLeft: useSlowToEnd(isLeft && isOn), goOn };
}
