/** Holds a value for as long as a change of it would move things under a hand. */
import { useEffect, useRef, useState, type RefObject } from "react";
import { isFree } from "./hands.js";

/** How often to look, while something waits to change. */
const LOOK_EVERY = 200;
/** So many times in a row: a pointer that only passes by the edge comes back. */
const LOOKS = 3;

/** A menu or a question. A tooltip isn't one. */
const OVER = "dialog[open], [role=menu]:popover-open";

/**
 * `wanted`, as it was when `part` came on the screen. A new value waits until
 * nobody points at the part, has the focus in it, or presses anything.
 */
export function useHandsOff<T>(
  part: RefObject<HTMLElement | null>,
  wanted: T,
): T {
  const [held, setHeld] = useState(wanted);
  const isPressing = useRef(false);
  const isTouch = useRef<boolean | null>(null);
  const touchedAt = useRef<number | null>(null);
  /** Where the mouse is. The page can move below one that rests. */
  const mouse = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const over = new AbortController();
    const listen = (name: string, on: (event: PointerEvent) => void) =>
      window.addEventListener(name, on as EventListener, {
        signal: over.signal,
        capture: true,
        passive: true,
      });
    const follow = (event: PointerEvent) => {
      const { pointerType, clientX: x, clientY: y, target } = event;
      isTouch.current = pointerType === "touch";
      mouse.current = isTouch.current ? null : { x, y };
      if (isTouch.current && part.current?.contains(target as Node)) {
        touchedAt.current = performance.now();
      }
    };
    listen("pointermove", follow);
    listen("pointerover", follow);
    listen("pointerdown", (event) => {
      isPressing.current = true;
      follow(event);
    });
    for (const name of ["pointerup", "pointercancel"]) {
      listen(name, (event) => {
        isPressing.current = false;
        follow(event);
      });
    }
    // It has left the window.
    listen("pointerout", ({ relatedTarget }) => {
      if (relatedTarget === null) mouse.current = null;
    });
    window.addEventListener("blur", () => (isPressing.current = false), {
      signal: over.signal,
    });
    return () => over.abort();
  }, [part]);

  useEffect(() => {
    if (Object.is(held, wanted)) return;
    let looks = 0;
    const look = () => {
      const element = part.current;
      if (!element) return;
      const { left, right, top, bottom } = element.getBoundingClientRect();
      const at = mouse.current;
      const touch =
        isTouch.current ?? window.matchMedia("(pointer: coarse)").matches;
      const free = isFree(
        {
          isPressing: isPressing.current,
          isCovered: document.querySelector(OVER) !== null,
          hasFocus: element.matches(
            // A finger leaves the focus on whatever it has pressed.
            touch ? ":has(:focus-visible)" : ":focus-within",
          ),
          isTouch: touch,
          isPointedAt:
            element.matches(":hover") ||
            (at !== null &&
              at.x >= left &&
              at.x <= right &&
              at.y >= top &&
              at.y <= bottom),
          isInSight: bottom > 0 && top < window.innerHeight,
          touchedAt: touchedAt.current,
        },
        performance.now(),
      );
      looks = free ? looks + 1 : 0;
      if (looks >= LOOKS) setHeld(wanted);
    };
    const timer = setInterval(look, LOOK_EVERY);
    return () => clearInterval(timer);
  }, [part, held, wanted]);
  return held;
}
