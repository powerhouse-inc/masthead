/** For each thing that can be moved, within a `<Moving>`. */
import type { HTMLAttributes, KeyboardEvent, PointerEvent } from "react";
import { hasLetters } from "../lib/use-letters.js";
import { followPointer } from "./drag.js";
import { useMover, useMoving } from "./moving-context.js";

export interface Movable {
  isHeld: boolean;
  /** It was dropped, and the answer isn't there yet. */
  isLanding: boolean;
  /** It has just been moved here. */
  isLanded: boolean;
  /** Why it has to stay, or null. */
  why: string | null;
  /** Only for the moment, so its button stays and says why. */
  isPaused: boolean;
  /** For a button: picks it up, or puts it back. */
  pick: () => void;
  /** For the thing itself. What is in it and has `data-stays` starts no drag. */
  props: HTMLAttributes<HTMLElement> & { "data-movable": string };
}

export function useMovable(id: string): Movable {
  const { mover, rules } = useMoving();
  const isHeld = useMover((now) => now.held()?.id === id);
  const isLanding = useMover((now) => now.landing(id) !== null);
  const isLanded = useMover((now) => now.landed()?.id === id);
  const why = rules.whyNot(id);
  function pick() {
    if (isHeld) mover.cancel();
    else mover.pickUp(id, "choose");
  }
  function onPointerDown(event: PointerEvent<HTMLElement>) {
    const { button, pointerType, target, currentTarget, pointerId } = event;
    if (button !== 0 || pointerType === "touch" || mover.held()) return;
    if (target instanceof Element && target.closest("[data-stays]")) return;
    const { clientX: x, clientY: y } = event;
    followPointer({ id, card: currentTarget, pointerId, x, y }, mover);
  }
  function onKeyDown(event: KeyboardEvent) {
    const { key, ctrlKey, metaKey, altKey, repeat } = event;
    if (key.toLowerCase() !== "m" || !hasLetters()) return;
    if (ctrlKey || metaKey || altKey || repeat) return;
    event.preventDefault();
    pick();
  }
  return {
    isHeld,
    isLanding,
    isLanded,
    why,
    isPaused: why !== null && why === rules.paused,
    pick,
    props: {
      "data-movable": id,
      onPointerDown,
      onKeyDown,
      // The browser's own drag of a link would get in the way.
      onDragStart: (event) => event.preventDefault(),
    },
  };
}
