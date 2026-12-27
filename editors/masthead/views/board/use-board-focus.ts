/**
 * Where the keyboard goes on. `Moving` takes it along with a post. This is for
 * what only the board has: a panel that a drop has opened, and posts that go
 * where the board doesn't show them.
 */
import { useEffect, useRef, type RefObject } from "react";
import { focusCard } from "./card-keys.js";
import type { BoardMoves } from "./use-board-moves.js";
import { isNowhere } from "../../lib/focus.js";

const cardOf = (area: Element | null, id: string) =>
  area?.querySelector(`[data-movable="${CSS.escape(id)}"]`);

const ARROW = /^Arrow(?:Up|Down|Left|Right)$/;

/** With the focus on no card, an arrow goes to the one used last, or the first. */
function useArrowsIn(
  areaRef: RefObject<HTMLElement | null>,
  touched: string | null,
) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const { key, target, ctrlKey, metaKey, altKey, shiftKey } = event;
      if (!ARROW.test(key) || ctrlKey || metaKey || altKey || shiftKey) return;
      const area = areaRef.current;
      const app = area?.closest(".mh-app");
      const isOnCard = !isNowhere() && target !== area?.closest("main");
      if (!area || event.defaultPrevented || isOnCard) return;
      if (app?.querySelector("dialog[open], [role=menu]:popover-open")) return;
      const card =
        (touched === null ? null : cardOf(area, touched)) ??
        area.querySelector("[data-step] [data-movable]");
      if (!card) return;
      event.preventDefault();
      focusCard(card);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [areaRef, touched]);
}

export function useBoardFocus(
  areaRef: RefObject<HTMLElement | null>,
  { opened, moved }: BoardMoves,
  /** The card that somebody has used last. */
  touched: string | null,
) {
  useArrowsIn(areaRef, touched);

  /** After a panel, back on the card, unless the browser has done that. */
  const asked = useRef<string | null>(null);
  useEffect(() => {
    const id = asked.current;
    asked.current = opened?.postId ?? null;
    if (opened || id === null || !isNowhere()) return;
    focusCard(cardOf(areaRef.current, id));
  }, [opened, areaRef]);

  /**
   * In the archive, or among the older posts: then on the button or the link
   * that leads there, and not on a neighbor that has nothing to do with it.
   */
  const done = useRef<typeof moved>(null);
  useEffect(() => {
    // Once for each move, and not again after the next panel.
    if (moved === null || opened || done.current === moved) return;
    let frame = requestAnimationFrame(() => {
      // `Moving` has its turn in the frame before.
      frame = requestAnimationFrame(() => {
        done.current = moved;
        const area = areaRef.current;
        const active = document.activeElement;
        // Nobody is taken out of a field, or away from their mouse.
        const isOurs = active?.matches("[data-movable] *, .mh-moving");
        if (!area || !isOurs || cardOf(area, moved.postId)) return;
        const way = area.querySelector<HTMLElement>(`[data-way="${moved.to}"]`);
        way?.focus({ preventScroll: !active?.matches(":focus-visible") });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [moved, opened, areaRef]);
}
