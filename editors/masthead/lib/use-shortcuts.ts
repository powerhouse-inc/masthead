/** The app's keys, and the wall between it and Connect's. */
import { useEffect, useRef, type RefObject } from "react";
import { shortcutOf } from "./commands.js";
import { hrefOf } from "./place.js";
import { hasLetters } from "./use-letters.js";
import { goTo } from "./use-place.js";

const TYPING =
  "input:not([type=radio], [type=checkbox]), textarea, select, [contenteditable]";

/** Whether the keys go to a text, and not to the app. */
const isTyping = (target: EventTarget | null) =>
  target instanceof Element && target.closest(TYPING) !== null;

/** A dialog or a menu that is open has the keys to itself. */
const isCovered = (app: Element) =>
  app.querySelector("dialog[open], [role=menu]:popover-open") !== null;

interface Handlers {
  openPalette: () => void;
  /** Takes back what a toast still offers to. False if none does. */
  undo: () => boolean;
}

/**
 * Listens for the app's shortcuts while the focus is in the app, or nowhere.
 *
 * Connect's document editor binds Ctrl+Z and Ctrl+Y for the whole page and
 * undoes the open document's last operation with them. The app never draws that
 * editor, but it also stops these keys before anything else hears them. The
 * browser's own undo in a text field isn't a listener, so it goes on working.
 */
export function useShortcuts(
  app: RefObject<HTMLElement | null>,
  { openPalette, undo }: Handlers,
) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const { target } = event;
      const isOurs =
        target === document.body ||
        (target instanceof Node && app.current?.contains(target));
      if (!isOurs) return;
      const letter = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && /^[zy]$/.test(letter)) {
        event.stopImmediatePropagation();
      }
      if (event.repeat) return;
      const meant = shortcutOf(event, isTyping(target), hasLetters());
      if (meant === null) return;
      if (app.current && isCovered(app.current)) {
        if (meant === "palette") event.preventDefault();
        return;
      }
      if (meant === "undo") {
        if (undo()) event.preventDefault();
        return;
      }
      event.preventDefault();
      if (meant === "palette") openPalette();
      else goTo(hrefOf(meant));
    }
    // First of all, before the listeners of the page around the app.
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [app, openPalette, undo]);
}

/**
 * Single keys of one screen, as long as it is there. They follow the switch for
 * single letters, and never take a key from somebody who is writing.
 */
export function useKeys(
  part: RefObject<HTMLElement | null>,
  onKey: (key: string) => boolean,
) {
  const handler = useRef(onKey);
  useEffect(() => {
    handler.current = onKey;
  });
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const { target, key, ctrlKey, metaKey, altKey, repeat } = event;
      const app = part.current?.closest(".mh");
      if (!app || ctrlKey || metaKey || altKey || repeat || !hasLetters()) {
        return;
      }
      const isOurs =
        target === document.body ||
        (target instanceof Node && app.contains(target));
      if (!isOurs || isTyping(target) || isCovered(app)) return;
      if (handler.current(key.toLowerCase())) event.preventDefault();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [part]);
}
