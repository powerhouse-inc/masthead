/**
 * Whether the pointer or the keyboard is on one of the things that were said,
 * and where the focus goes when one of them goes away.
 */
import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
} from "react";

/** The focus of a click or a tap isn't seen, and holds nothing. */
const isSeenIn = (box: HTMLElement | null) => {
  const active = document.activeElement;
  return !!box?.contains(active) && !!active?.matches(":focus-visible");
};

/** One Enter too many on these would start something nobody has asked for. */
const STARTS = "button[type=submit], .mh-btn[data-look=solid]";

function headingOf(element: HTMLElement): HTMLElement {
  const screen = element.closest("main");
  const heading = screen?.querySelector<HTMLElement>("h1");
  if (!heading) return element;
  heading.tabIndex = -1;
  return heading;
}

/** `drawn` is what is in the box: it changes whenever something comes or goes. */
export function useHold(drawn: unknown) {
  const box = useRef<HTMLDivElement>(null);
  const [isPointed, setPointed] = useState(false);
  const [isFocused, setFocused] = useState(false);
  /** Where the mouse rests. A finger rests nowhere once it is lifted. */
  const mouse = useRef<{ x: number; y: number } | null>(null);
  /** Where the focus was before it came in here. */
  const origin = useRef<HTMLElement | null>(null);

  // What the pointer or the focus was on may be gone, and no event says so.
  useLayoutEffect(() => {
    const at = mouse.current;
    const under = at && document.elementFromPoint(at.x, at.y);
    setPointed(!!under && !!box.current?.contains(under));
    setFocused(isSeenIn(box.current));
  }, [drawn]);

  /** Before the one with `id` is taken away. */
  const passFocus = useCallback(
    (id: number, next: number | null, isByKey: boolean) => {
      const active = document.activeElement;
      const row = box.current?.querySelector(`[data-id="${id}"]`);
      if (!(active instanceof HTMLElement) || !row?.contains(active)) return;
      const to =
        next === null
          ? isByKey && origin.current?.matches(STARTS)
            ? headingOf(origin.current)
            : origin.current
          : box.current?.querySelector<HTMLElement>(
              `[data-id="${next}"] button`,
            );
      if (to?.isConnected) to.focus({ preventScroll: true });
      else active.blur();
    },
    [],
  );

  const point = ({ pointerType, clientX, clientY }: PointerEvent) => {
    mouse.current = pointerType === "touch" ? null : { x: clientX, y: clientY };
  };
  const on = {
    onPointerEnter(event: PointerEvent) {
      point(event);
      setPointed(true);
    },
    onPointerMove(event: PointerEvent) {
      point(event);
      setPointed(true);
    },
    onPointerLeave() {
      mouse.current = null;
      setPointed(false);
    },
    onFocus({ target, relatedTarget }: FocusEvent) {
      if (!box.current?.contains(relatedTarget)) {
        origin.current = relatedTarget as HTMLElement | null;
      }
      setFocused(target.matches(":focus-visible"));
    },
    onBlur({ relatedTarget }: FocusEvent) {
      if (!box.current?.contains(relatedTarget)) setFocused(false);
    },
    // Whoever uses a key on it sees where they are from then on.
    onKeyDown: () => setFocused(true),
  };
  return { isHeld: isPointed || isFocused, box, on, passFocus };
}
