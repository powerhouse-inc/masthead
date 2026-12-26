/** What the parts of a screen with things to move share. */
import { createContext, useContext, useSyncExternalStore } from "react";
import type { Mover, MoveRules, Target } from "../lib/moving.js";

export const MovingContext = createContext<{
  mover: Mover;
  rules: MoveRules;
  /** The bar lists the places, so nobody has to find them on the screen. */
  isListed?: boolean;
} | null>(null);

export function useMoving() {
  const moving = useContext(MovingContext);
  if (!moving) throw new Error("This needs a <Moving> around it.");
  return moving;
}

/** Something that the mover knows. Draws again only once it has changed. */
export function useMover<T extends string | boolean | null>(
  read: (mover: Mover) => T,
): T {
  const { mover } = useMoving();
  const now = () => read(mover);
  return useSyncExternalStore(mover.subscribe, now, now);
}

/**
 * What dropping the thing that is being moved would do at a place, or null as
 * long as nothing is. For words beside the place, such as `why` in a column.
 */
export function useTarget(key: string): Target | null {
  const { rules } = useMoving();
  const id = useMover((mover) => mover.held()?.id ?? null);
  return id === null ? null : rules.target(id, key);
}
