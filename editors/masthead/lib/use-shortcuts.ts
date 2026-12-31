/** The app's keys, and the wall between it and Connect's. */
import { useEffect, useRef, type RefObject } from "react";
import { digitOf, hasAltGr, letterOf, shortcutOf } from "./commands.js";
import { hrefOf } from "./place.js";
import { typeAhead } from "./type-ahead.js";
import { hasLetters } from "./use-letters.js";
import { goTo, isHere } from "./use-place.js";

const TYPING =
  "input:not([type=radio], [type=checkbox]), textarea, select, [contenteditable]";

/** Whether the keys go to a text, and not to the app. */
const isTyping = (target: EventTarget | null) =>
  target instanceof Element && target.closest(TYPING) !== null;

/** Ctrl+K on marked words makes a link of them, where a text takes links. */
const wantsLink = (target: EventTarget | null) =>
  target instanceof HTMLTextAreaElement &&
  target.dataset.links !== undefined &&
  target.selectionStart !== target.selectionEnd;

/** A dialog, a menu or a phone's sidebar that is open has the keys to itself. */
const isCovered = (app: Element) =>
  app.querySelector(
    "dialog[open], [role=menu]:popover-open, [data-app-sidebar=open]",
  ) !== null;

/** The first words of a new post, whose page isn't there yet. */
const startsText = (event: KeyboardEvent) =>
  !isTyping(event.target) &&
  (isHere("new") || isHere("post")) &&
  typeAhead.take(event);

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
      if (startsText(event)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      const letter = letterOf(event);
      const isCommand = (event.ctrlKey || event.metaKey) && !hasAltGr(event);
      if (isCommand && /^[zy]$/.test(letter)) {
        event.stopImmediatePropagation();
      }
      if (event.repeat) return;
      const meant = shortcutOf(event, isTyping(target), hasLetters());
      if (meant === null) return;
      if (meant === "palette" && wantsLink(target)) return;
      if (app.current && isCovered(app.current)) {
        if (meant === "palette") event.preventDefault();
        return;
      }
      if (meant === "undo") {
        if (undo()) event.preventDefault();
        return;
      }
      // It is open already, and may have a slot in its address.
      if (meant === "new" && isHere("new")) return;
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

/** Something that has a use for keys of its own. */
const PRESSABLE = "button, a, select, summary";

/** Whether a key is meant for this app, and nothing is open over it. */
const isFor = (app: Element, target: EventTarget | null) =>
  (target === document.body ||
    (target instanceof Node && app.contains(target))) &&
  !isCovered(app);

/**
 * Ctrl or Cmd with Enter, also while somebody writes: on to what comes next. It
 * only goes there, and presses nothing.
 */
export function useGoOn(part: RefObject<HTMLElement | null>, goOn: () => void) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const { key, target, ctrlKey, metaKey, shiftKey, altKey } = event;
      if (key !== "Enter" || !(ctrlKey || metaKey) || shiftKey || altKey)
        return;
      const app = part.current?.closest(".mh");
      if (!app || !isFor(app, target)) return;
      event.preventDefault();
      if (!event.repeat) goOn();
    }
    // Before a button that has the focus takes it for a press.
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [part, goOn]);
}

/** What a single key of a screen can be. */
export interface ScreenKey {
  letter: string;
  digit: number | null;
}

/**
 * Single keys of one screen, as long as it is there. They follow the switch for
 * single letters, and never take a key from somebody who is writing. Numbers
 * don't count either while the focus is on something to press.
 */
export function useKeys(
  part: RefObject<HTMLElement | null>,
  onKey: (key: ScreenKey) => boolean,
) {
  const handler = useRef(onKey);
  useEffect(() => {
    handler.current = onKey;
  });
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const { target, ctrlKey, metaKey, altKey, repeat } = event;
      const app = part.current?.closest(".mh");
      // The app has gone elsewhere with it, and this screen isn't meant.
      if (event.defaultPrevented) return;
      const hasModifier = ctrlKey || metaKey || altKey || hasAltGr(event);
      if (!app || hasModifier || repeat || !hasLetters()) return;
      if (!isFor(app, target) || isTyping(target)) return;
      const isOnButton =
        target instanceof Element && target.closest(PRESSABLE) !== null;
      const digit = isOnButton ? null : digitOf(event);
      if (handler.current({ letter: letterOf(event), digit })) {
        event.preventDefault();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [part]);
}
