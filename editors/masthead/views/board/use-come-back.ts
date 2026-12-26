/**
 * Back from a post leads to the same place on the board, with the keyboard on
 * the card that was opened. From any other screen, the board starts at the top.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { STEPS, type Step } from "../../lib/board.js";
import type { Place } from "../../lib/place.js";
import { spotOf } from "../../lib/whose.js";
import type { Extra } from "./BoardColumn.js";
import { focusCard } from "./card-keys.js";

interface Spot {
  /** Who left it there. */
  whose: string;
  search: string;
  /** The card that was used last, and how far below the top of the page. */
  id: string | null;
  offset: number;
  scrollTop: number;
  /** What "Show more" had opened. */
  extra: Extra;
}

/** Of the last time somebody left the board, as long as the page is open. */
let left: Spot | null = null;

const cardOf = (area: Element, id: string | null) =>
  id === null ? null : area.querySelector(`[data-movable="${CSS.escape(id)}"]`);

/** Where to go on, or null to start at the top. */
export const spotFor = (place: Place, personId: string): Spot | null =>
  spotOf(left, place, personId);

export function useComeBack(
  personId: string,
  areaRef: RefObject<HTMLElement | null>,
  { search = "" }: Place,
  /** From `spotFor`, as the board opened. */
  spot: Spot | null,
  { touched, extra }: { touched: string | null; extra: Extra },
) {
  const now = useRef({ whose: personId, search, touched, extra });
  useLayoutEffect(() => {
    now.current = { whose: personId, search, touched, extra };
  });
  useLayoutEffect(() => {
    const area = areaRef.current;
    const scroller = area?.closest(".mh-scroll");
    if (!area || !scroller) return;
    // It is all still there while it is taken away.
    return () => {
      const { whose, search: at, touched: id, extra: more } = now.current;
      const card = cardOf(area, id);
      const offset = card?.getBoundingClientRect().top ?? 0;
      const { scrollTop } = scroller;
      left = { whose, search: at, id, offset, scrollTop, extra: more };
    };
  }, [areaRef]);

  // After the shell, which starts every screen at its top.
  useEffect(() => {
    const area = areaRef.current;
    const scroller = area?.closest(".mh-scroll");
    if (!area || !scroller || !spot) return;
    const card = cardOf(area, spot.id);
    if (!card) {
      scroller.scrollTop = spot.scrollTop;
      return;
    }
    scroller.scrollTop += card.getBoundingClientRect().top - spot.offset;
    focusCard(card, { preventScroll: true });
  }, [areaRef, spot]);
}

/** Once, as the board opens: the column to start at, or null for the top. */
export function useStart(
  areaRef: RefObject<HTMLElement | null>,
  step: Step | null,
) {
  const [first] = useState(step);
  useEffect(() => {
    if (first === null || first === STEPS[0]) return;
    areaRef.current
      ?.querySelector(`[data-step="${first}"]`)
      ?.scrollIntoView({ block: "start" });
  }, [areaRef, first]);
}
