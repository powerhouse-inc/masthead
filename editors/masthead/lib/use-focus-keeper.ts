/** Keeps the keyboard's place when the thing it was on is done and goes away. */
import {
  useLayoutEffect,
  useRef,
  type FocusEvent,
  type RefObject,
} from "react";

/**
 * For a list whose rows disappear once they are dealt with. Spread `watch` on
 * the element around it. If the focus goes away with a row, it moves to
 * `fallback`, usually the headline, instead of to the top of the page.
 */
export function useFocusKeeper(fallback: RefObject<HTMLElement | null>) {
  const wasInside = useRef(false);
  useLayoutEffect(() => {
    if (!wasInside.current || document.activeElement !== document.body) return;
    wasInside.current = false;
    fallback.current?.focus({ preventScroll: true });
  });
  return {
    onFocus: () => {
      wasInside.current = true;
    },
    onBlur: ({ currentTarget, relatedTarget }: FocusEvent) => {
      // No other target: a press on nothing, or the element is gone.
      if (relatedTarget && !currentTarget.contains(relatedTarget)) {
        wasInside.current = false;
      }
    },
  };
}
