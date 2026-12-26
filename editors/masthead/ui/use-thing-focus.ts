/** The keyboard's place on a screen where things change their places. */
import { useCallback, useEffect, type RefObject } from "react";

/** A dialog or a menu that is open has the keys to itself. */
export const OPEN = "dialog[open], [role=menu]:popover-open";
const WRITING = "input, textarea, select, [contenteditable]";
const REACHABLE = "a[href], button:not([tabindex='-1'])";

const thing = (id: string) => `[data-movable="${CSS.escape(id)}"] a`;
const place = (key: string) => `[data-target="${CSS.escape(key)}"]`;

/**
 * Puts the focus on a thing, best on the one at that place. If the thing isn't
 * on the page, the focus goes to what is at the place now.
 *
 * A thing that has the focus takes it along, whoever moves it: Undo and a
 * colleague do as well as the person at the keyboard.
 */
export function useThingFocus(areaRef: RefObject<HTMLElement | null>) {
  const focusOn = useCallback(
    (id: string, key: string | null) => {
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
      (found ?? part).focus({ preventScroll: found === null });
    },
    [areaRef],
  );

  useEffect(() => {
    const part = areaRef.current;
    if (!part) return;
    let last: { element: Element; id: string; key: string | null } | null =
      null;
    const onFocus = ({ target }: FocusEvent) => {
      last = null;
      if (!(target instanceof Element)) return;
      const id = target.closest<HTMLElement>("[data-movable]")?.dataset.movable;
      if (id === undefined) return;
      const zone = target.closest<HTMLElement>("[data-target]");
      last = { element: target, id, key: zone?.dataset.target ?? null };
    };
    // It is taken out in one place and drawn anew in another.
    const observer = new MutationObserver(() => {
      if (!last || last.element.isConnected) return;
      const { id, key } = last;
      last = null;
      if (document.activeElement === document.body) focusOn(id, key);
    });
    document.addEventListener("focusin", onFocus);
    observer.observe(part, { childList: true, subtree: true });
    return () => {
      document.removeEventListener("focusin", onFocus);
      observer.disconnect();
    };
  }, [areaRef, focusOn]);
  return focusOn;
}
