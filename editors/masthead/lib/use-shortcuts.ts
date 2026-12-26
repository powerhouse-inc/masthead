/** The app's keys, and the wall between it and Connect's. */
import { useEffect, type RefObject } from "react";
import { shortcutOf } from "./commands.js";
import { hrefOf } from "./place.js";
import { hasLetters } from "./use-letters.js";
import { goTo } from "./use-place.js";

const TYPING = "input, textarea, select, [contenteditable]";

/** Whether the keys go to a text, and not to the app. */
const isTyping = (target: EventTarget | null) =>
  target instanceof Element && target.closest(TYPING) !== null;

/** Ctrl+K on marked words makes a link of them, where a text takes links. */
const wantsLink = (target: EventTarget | null) =>
  target instanceof HTMLTextAreaElement &&
  target.dataset.links !== undefined &&
  target.selectionStart !== target.selectionEnd;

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
      if (meant === "palette" && wantsLink(target)) return;
      // A dialog or a menu that is open has the keys to itself.
      if (
        app.current?.querySelector("dialog[open], [role=menu]:popover-open")
      ) {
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
