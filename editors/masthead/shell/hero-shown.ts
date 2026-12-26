/**
 * The Desk shows the run sheet itself, so the strip on top only comes once that
 * has scrolled away. The Desk says when.
 */
import { createContext, useContext } from "react";

export const HeroShownContext = createContext<(isShown: boolean) => void>(
  () => undefined,
);

export const useHeroShown = () => useContext(HeroShownContext);
