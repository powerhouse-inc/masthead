/** What the parts of a screen with things to move share. */
import { createContext, useContext } from "react";
import type { Mover, MoveRules } from "../lib/moving.js";

export const MovingContext = createContext<{
  mover: Mover;
  rules: MoveRules;
} | null>(null);

export function useMoving() {
  const moving = useContext(MovingContext);
  if (!moving) throw new Error("This needs a <Moving> around it.");
  return moving;
}
