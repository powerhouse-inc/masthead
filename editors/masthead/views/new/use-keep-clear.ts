/** Keeps what somebody types or has the focus on out from under the bars. */
import { useLayoutEffect, type RefObject } from "react";

/** So much room there is around it, in pixels, for the ring of the focus. */
const ROOM = 10;

interface Edges {
  top: number;
  bottom: number;
}

/** What decides how wide a text runs, and so on which line the cursor is. */
const LIKE = [
  "font",
  "letterSpacing",
  "padding",
  "borderWidth",
  "borderStyle",
  "boxSizing",
  "lineHeight",
  "overflowWrap",
] as const;

/** The line that the cursor is on. A text field doesn't tell where that is. */
function lineIn(area: HTMLTextAreaElement): Edges {
  const style = getComputedStyle(area);
  const copy = document.createElement("div");
  for (const name of LIKE) copy.style[name] = style[name];
  copy.style.cssText += `;position:absolute;visibility:hidden;white-space:pre-wrap;width:${area.clientWidth}px`;
  const cursor = document.createElement("span");
  cursor.textContent = "\u200b";
  copy.append(area.value.slice(0, area.selectionEnd), cursor);
  area.after(copy);
  const inside = cursor.offsetTop - area.scrollTop;
  const { height } = cursor.getBoundingClientRect();
  copy.remove();
  const top = area.getBoundingClientRect().top + inside;
  return { top, bottom: top + height };
}

/** The whole of it if there is room for it, or else the line in it. */
function edgesOf(element: Element, room: number): Edges {
  // A radio button is unseen, and its card is what people see.
  const seen = element.closest(".mh-choice") ?? element;
  const { top, bottom } = seen.getBoundingClientRect();
  const isTall = bottom - top + 2 * ROOM > room;
  return isTall && element instanceof HTMLTextAreaElement
    ? lineIn(element)
    : { top, bottom };
}

/**
 * For a page with a bar that stays at its end, below the app's own on top. It
 * also tells the stylesheets how high the bar is, as `--mh-go`.
 */
export function useKeepClear(
  part: RefObject<HTMLElement | null>,
  bar: RefObject<HTMLElement | null>,
  /** The bar is another element then. */
  isPhone: boolean,
) {
  useLayoutEffect(() => {
    const page = part.current;
    const foot = bar.current;
    const app = page?.closest<HTMLElement>(".mh-app");
    const scroller = page?.closest(".mh-scroll");
    if (!page || !foot || !app || !scroller) return;
    let frame = 0;

    function clear() {
      const active = document.activeElement;
      if (!page || !foot || !scroller || !active) return;
      if (!page.contains(active) || foot.contains(active)) return;
      const view = scroller.getBoundingClientRect();
      const head = scroller.querySelector(".mh-top");
      const start = head?.getBoundingClientRect().bottom ?? view.top;
      const isStuck = getComputedStyle(foot).position === "sticky";
      const end = isStuck ? foot.getBoundingClientRect().top : view.bottom;
      const { top, bottom } = edgesOf(active, end - start);
      const above = top - ROOM - start;
      const below = bottom + ROOM - end;
      // The top comes first, if there isn't room for all of it.
      if (above < 0) scroller.scrollBy(0, above);
      else if (below > 0) scroller.scrollBy(0, Math.min(below, above));
    }
    /** After the browser has scrolled by itself. */
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(clear);
    };
    const observer = new ResizeObserver(() => {
      app.style.setProperty("--mh-go", `${foot.offsetHeight}px`);
      soon();
    });
    observer.observe(foot);
    observer.observe(scroller);
    page.addEventListener("focusin", soon);
    page.addEventListener("input", soon);
    page.addEventListener("keyup", soon);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      app.style.removeProperty("--mh-go");
      page.removeEventListener("focusin", soon);
      page.removeEventListener("input", soon);
      page.removeEventListener("keyup", soon);
    };
  }, [part, bar, isPhone]);
}
