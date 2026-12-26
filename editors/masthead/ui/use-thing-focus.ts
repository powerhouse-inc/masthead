/** The keyboard's place on a screen where things change their places. */
import { useCallback, useEffect, useRef, type RefObject } from "react";

/** A dialog or a menu that is open has the keys to itself. */
export const OPEN = "dialog[open], [role=menu]:popover-open";
const WRITING = "input, textarea, select, [contenteditable]";
const REACHABLE = "a[href], button:not([tabindex='-1'])";

const thing = (id: string) => `[data-movable="${CSS.escape(id)}"] a`;
const place = (key: string) => `[data-target="${CSS.escape(key)}"]`;

/** What lies over the page for a while, and may have the focus meanwhile. */
const OVER = `${OPEN}, .mh-toasts`;

interface Thing {
  id: string;
  /** The place it was at. */
  key: string | null;
}

/**
 * Puts the focus on a thing, best on the one at that place. If the thing isn't
 * on the page, the focus goes to what is at the place now.
 *
 * A thing that has the focus takes it along, whoever moves it: Undo and a
 * colleague do as well as the person at the keyboard. It also gets it back from
 * a toast or a dialog, even if it was moved meanwhile. `lastMoved` is for those
 * who come to the toast after a drag.
 */
export function useThingFocus(
  areaRef: RefObject<HTMLElement | null>,
  lastMoved: () => Thing | null,
) {
  const focusOn = useCallback(
    (id: string, key: string | null, scrolls = true) => {
      const part = areaRef.current;
      const active = document.activeElement;
      if (!part || active?.closest(WRITING) || document.querySelector(OPEN)) {
        return;
      }
      const find = (what: string) => part.querySelector<HTMLElement>(what);
      const found =
        (key === null ? null : find(`${place(key)} ${thing(id)}`)) ??
        find(thing(id)) ??
        (key === null ? null : find(`${place(key)} :is(${REACHABLE})`));
      (found ?? part).focus({ preventScroll: found === null || !scrolls });
    },
    [areaRef],
  );
  const landed = useRef(lastMoved);
  useEffect(() => {
    landed.current = lastMoved;
  });

  useEffect(() => {
    const app = areaRef.current?.closest(".mh-app");
    if (!app) return;
    let last: (Thing & { element: Element; isVisible: boolean }) | null = null;
    /** The focus is in a toast or a dialog, and comes back from there. */
    let away: { isVisible: boolean; isToast: boolean } | null = null;

    function onFocusIn({ target }: FocusEvent) {
      if (!(target instanceof Element)) return;
      const isVisible = target.matches(":focus-visible");
      const isToast = target.closest(".mh-toasts") !== null;
      away = target.closest(OVER) ? { isVisible, isToast } : null;
      if (away) return;
      last = null;
      const id = target.closest<HTMLElement>("[data-movable]")?.dataset.movable;
      if (id === undefined) return;
      const zone = target.closest<HTMLElement>("[data-target]");
      const key = zone?.dataset.target ?? null;
      last = { element: target, id, key, isVisible };
    }
    /** Somebody has left it for good, with a click beside it. */
    function onFocusOut({ relatedTarget }: FocusEvent) {
      if (relatedTarget !== null) return;
      queueMicrotask(() => {
        const isLeft = document.activeElement === document.body && !away;
        if (isLeft && last?.element.isConnected) last = null;
      });
    }
    // A thing is taken out in one place and drawn anew in another. A toast and
    // a dialog are just taken out.
    const observer = new MutationObserver(() => {
      if (document.activeElement !== document.body) return;
      if (document.querySelector(OPEN)) return;
      if (away) {
        const { isVisible, isToast } = away;
        // A toast is about what was moved last. A dialog is about anything.
        const back = last ?? (isToast ? landed.current() : null);
        away = null;
        // Nothing scrolls for somebody with a mouse or a thumb.
        if (back) focusOn(back.id, back.key, isVisible);
      } else if (last && !last.element.isConnected) {
        const { id, key, isVisible } = last;
        last = null;
        focusOn(id, key, isVisible);
      }
    });
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    observer.observe(app, { childList: true, subtree: true });
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      observer.disconnect();
    };
  }, [areaRef, focusOn]);
  return focusOn;
}
