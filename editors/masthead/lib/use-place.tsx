/** Which screen is open, as the address says. */
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { placeIn, type Place, type View } from "./place.js";

const PlaceContext = createContext<Place | null>(null);

export function usePlace(): Place {
  const place = useContext(PlaceContext);
  if (!place) throw new Error("usePlace needs a <PlaceProvider>.");
  return place;
}

/**
 * For what isn't a link, such as the end of a form. Links use `hrefOf`. With
 * `isInstead`, Back doesn't lead to the screen that one leaves.
 */
export function goTo(href: string, isInstead = false) {
  if (href === window.location.hash) return;
  // The old screen stays for a moment, and the next key isn't meant for it.
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  if (!isInstead) {
    window.location.hash = href;
    return;
  }
  // By itself, `replace` would start from a `<base>` that the page may have.
  const next = new URL(window.location.href);
  next.hash = href;
  window.location.replace(next);
}

/** Whether the address leads to this screen, also if it isn't drawn yet. */
export const isHere = (view: View): boolean =>
  placeIn(window.location.hash).view === view;

/**
 * For a screen that turns its own pages. The address goes along, so a reload and
 * a link lead to the page. Back leads to the screen before, and the focus stays
 * where it is.
 */
export function turnTo(href: string) {
  // By itself, `replace` would start from a `<base>` that the page may have.
  const next = new URL(window.location.href);
  next.hash = href;
  window.location.replace(next);
}

export const isCalm = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function PlaceProvider({ children }: { children: ReactNode }) {
  const [place, setPlace] = useState(() => placeIn(window.location.hash));

  useEffect(() => {
    let shown = window.location.hash;
    let opener: View | undefined;
    function onChange() {
      // Connect's router can announce the same address again.
      if (window.location.hash === shown) return;
      const { view: from } = placeIn(shown);
      shown = window.location.hash;
      if (from !== "post") opener = from;
      const place = { ...placeIn(shown), from, opener };
      const isSameScreen = place.view === from;
      const next = () => setPlace(place);
      // It would show the old screen with the sidebar on it once more, while
      // the sidebar slides away by itself.
      const isMenuLeaving = document.querySelector("[data-app-sidebar]");
      const canGlide =
        "startViewTransition" in document && isMenuLeaving === null;
      if (isSameScreen || isCalm() || document.hidden || !canGlide) {
        return next();
      }
      // The clock glides from the Desk's band to the strip and back.
      const transition = document.startViewTransition(() => flushSync(next));
      // A second one before the first has ended skips it, which is fine.
      transition.ready.catch(() => undefined);
      transition.finished.catch(() => undefined);
    }
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);

  return <PlaceContext value={place}>{children}</PlaceContext>;
}
