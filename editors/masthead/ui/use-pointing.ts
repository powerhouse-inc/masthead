/** The mouse, while something is moved with the keys or by clicks. */
import { useEffect, type RefObject } from "react";
import type { Mover } from "../lib/moving.js";

/**
 * Tells the mover which place the pointer is on. Only one that moves counts:
 * when the page scrolls to where the arrow keys lead, other places come to lie
 * under a mouse that rests.
 */
export function usePointing(
  areaRef: RefObject<HTMLElement | null>,
  mover: Mover,
) {
  useEffect(() => {
    let last: { x: number; y: number } | null = null;
    function placeOf(target: EventTarget | null): string | null {
      if (!(target instanceof Element)) return null;
      if (!areaRef.current?.contains(target)) return null;
      const place = target.closest<HTMLElement>("[data-target]");
      return place?.dataset.target ?? null;
    }
    function onPointerMove(event: PointerEvent) {
      const { pointerType, clientX: x, clientY: y, target } = event;
      if (pointerType === "touch") return;
      const hasMoved = last
        ? last.x !== x || last.y !== y
        : event.movementX !== 0 || event.movementY !== 0;
      last = { x, y };
      if (hasMoved) mover.pointAt(placeOf(target));
    }
    // Also when the page has moved away below it, or it has left the window.
    function onPointerOut({ target, relatedTarget }: PointerEvent) {
      if (placeOf(target) !== placeOf(relatedTarget)) mover.pointAt(null);
    }
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerout", onPointerOut);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerout", onPointerOut);
    };
  }, [areaRef, mover]);
}
