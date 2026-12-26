/** Keeps what somebody types or has the focus on out from under the bars. */
import { useLayoutEffect, type RefObject } from "react";

type TextField = HTMLInputElement | HTMLTextAreaElement;
const isTextField = (target: EventTarget | null): target is TextField =>
  target instanceof HTMLTextAreaElement ||
  (target instanceof HTMLInputElement && target.selectionEnd !== null);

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
 * follows the focus, the typing and the cursor in a text, and nothing else:
 * whoever scrolls away stays there. It also tells the stylesheets how high the bar is, as `--mh-go`.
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

    /** How far it reaches over what is in view, above and below. */
    function overlap() {
      const active = document.activeElement;
      if (!page || !foot || !scroller || !active) return null;
      if (!page.contains(active) || foot.contains(active)) return null;
      const view = scroller.getBoundingClientRect();
      const head = scroller.querySelector(".mh-top");
      const start = head?.getBoundingClientRect().bottom ?? view.top;
      const isStuck = getComputedStyle(foot).position === "sticky";
      const end = isStuck ? foot.getBoundingClientRect().top : view.bottom;
      const { top, bottom } = edgesOf(active, end - start);
      return { above: top - ROOM - start, below: bottom + ROOM - end };
    }
    function isInView(grown: number) {
      const now = overlap();
      return now !== null && now.above >= 0 && now.below <= grown;
    }
    function clear() {
      const now = overlap();
      if (!now) return;
      // The top comes first, if there isn't room for all of it.
      if (now.above < 0) scroller?.scrollBy(0, now.above);
      else if (now.below > 0) {
        scroller?.scrollBy(0, Math.min(now.below, now.above));
      }
    }
    /** After the browser has scrolled by itself. */
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(clear);
    };
    /** Only if a key has moved the cursor. Others scroll, or do nothing. */
    function onKeyDown({ target }: KeyboardEvent) {
      if (!isTextField(target)) return;
      const { selectionStart, selectionEnd } = target;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const isMoved =
          target.selectionStart !== selectionStart ||
          target.selectionEnd !== selectionEnd;
        if (isMoved) clear();
      });
    }
    let height = foot.offsetHeight;
    const footSize = new ResizeObserver(() => {
      // It grows upwards. What it covers by that was in view until now.
      const grown = foot.offsetHeight - height;
      height = foot.offsetHeight;
      app.style.setProperty("--mh-go", `${height}px`);
      if (grown > 0 && isInView(grown)) soon();
    });
    // As when a phone's keyboard comes.
    const pageSize = new ResizeObserver(() => {
      if (isTextField(document.activeElement)) soon();
    });
    footSize.observe(foot);
    pageSize.observe(scroller);
    /** One that comes back from a toast was here before, and nothing moves. */
    const onFocusIn = ({ relatedTarget }: FocusEvent) => {
      const isBack =
        relatedTarget instanceof Element && relatedTarget.closest(".mh-toasts");
      if (!isBack) soon();
    };
    page.addEventListener("focusin", onFocusIn);
    page.addEventListener("input", soon);
    page.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      footSize.disconnect();
      pageSize.disconnect();
      app.style.removeProperty("--mh-go");
      page.removeEventListener("focusin", onFocusIn);
      page.removeEventListener("input", soon);
      page.removeEventListener("keydown", onKeyDown);
    };
  }, [part, bar, isPhone]);
}
