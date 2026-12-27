/** Keeps the keyboard's place when the thing it was on is done and goes away. */
import { useEffect, useRef, type RefObject } from "react";
import { isNowhere } from "./focus.js";

/**
 * For a part of the page whose rows and buttons disappear once they are dealt
 * with. If the focus goes away with one, it moves to `fallback`, usually the
 * headline, instead of to the top of the page. Gives the ref for the part.
 */
export function useFocusKeeper<T extends HTMLElement>(
  fallback: RefObject<HTMLElement | null>,
): RefObject<T | null> {
  const part = useRef<T>(null);
  useEffect(() => {
    const element = part.current;
    if (!element) return;
    let last: Element | null = null;
    const onFocus = ({ target }: FocusEvent) => {
      last = target instanceof Element ? target : null;
    };
    const observer = new MutationObserver(() => {
      if (!last || last.isConnected) return;
      last = null;
      if (!isNowhere()) return;
      fallback.current?.focus({ preventScroll: true });
    });
    element.addEventListener("focusin", onFocus);
    observer.observe(element, { childList: true, subtree: true });
    return () => {
      element.removeEventListener("focusin", onFocus);
      observer.disconnect();
    };
  }, [fallback]);
  return part;
}
