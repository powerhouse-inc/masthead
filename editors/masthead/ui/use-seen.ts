/**
 * For a text that somebody reads from top to bottom before they say yes: whether
 * everything new in it has been on their screen, and the way to what hasn't.
 */
import { useCallback, useEffect, useState, type RefObject } from "react";
import { isCalm } from "../lib/use-place.js";
import { LOOK_EVERY, scrollToBoxes, Sight } from "./in-sight.js";

/** New words, words that are gone, and whatever else says that it is new. */
const NEW = "ins, del, .mh-pencil, [data-see]";

interface Thing {
  /** The same as long as it says the same. */
  key: string;
  element: Element;
  boxes: DOMRect[];
}

function newIn(container: HTMLElement): Thing[] {
  const times = new Map<string, number>();
  return [...container.querySelectorAll(NEW)].flatMap((element) => {
    const file = element.querySelector(".mh-media");
    const says = file
      ? `${file.getAttribute("src")} ${file.getAttribute("alt")}`
      : `${element.tagName} ${element.textContent}`;
    const nth = times.get(says) ?? 0;
    times.set(says, nth + 1);
    // An image that hasn't loaded can't be seen, and so can't be approved.
    const isLoading = file !== null && !file.matches("[data-seen]");
    const boxes = [...(file ?? element).getClientRects()].filter(
      ({ width, height }) => width > 1 && height > 1,
    );
    const thing = { key: `${says} ${nth}`, element: file ?? element, boxes };
    return isLoading ? { ...thing, key: `${thing.key} loading` } : thing;
  });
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
      const { sight, done } = seen;
      const now = performance.now();
      const left = leftIn();
      for (const { key, boxes } of left) {
        const isLoading = key.endsWith(" loading");
        if (!isLoading && sight.look(key, frame, boxes, now)) done.add(key);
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
