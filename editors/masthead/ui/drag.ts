/**
 * The pointer's part in moving something: the copy that follows it, what lies
 * below it, scrolling at the edges, and turning a page by resting on a button.
 * Where it may go and what comes of it is the mover's.
 *
 * Fingers scroll, so they don't drag. They tap instead.
 */
import type { Mover } from "../lib/moving.js";

/** A shorter way is a click. */
const FAR_ENOUGH = 6;
/** So close to an edge the page scrolls, faster the closer it is. */
const EDGE = 70;
const FASTEST = 16;
/** So long the pointer rests on a button that turns the page. */
const REST = 550;
/** So close to the left or right edge, resting turns the page as well. */
const BRINK = 18;

interface Press {
  id: string;
  /** What follows the pointer. */
  card: HTMLElement;
  pointerId: number;
  x: number;
  y: number;
}

const keyBelow = (below: Element | null) =>
  below?.closest<HTMLElement>("[data-target]")?.dataset.target ?? null;

/** After a drag, the click that ends it isn't meant for a link. */
function swallowClick() {
  const swallow = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", swallow, true));
}

/** Follows a pointer that went down on something that can be moved. */
export function followPointer(press: Press, mover: Mover) {
  const { id, card, pointerId } = press;
  const app = card.closest<HTMLElement>(".mh-app");
  const scroller = app?.querySelector<HTMLElement>(".mh-scroll");
  if (!app || !scroller) return;

  let isDragging = false;
  let { x, y } = press;
  let frame = 0;
  let resting: {
    on: HTMLElement;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;
  const layer = document.createElement("div");
  const box = card.getBoundingClientRect();
  const ghost = card.cloneNode(true) as HTMLElement;

  function lift() {
    layer.className = "mh-ghosts";
    layer.setAttribute("aria-hidden", "true");
    ghost.className += " mh-ghost";
    ghost.removeAttribute("data-movable");
    ghost.style.width = `${Math.min(box.width, 240)}px`;
    // For a screen that hangs it below the pointer, and not where it was held.
    ghost.style.setProperty("--mh-grabbed", `${press.y - box.top}px`);
    layer.append(ghost);
    app!.append(layer);
    app!.dataset.dragging = "";
    window.getSelection()?.removeAllRanges();
  }

  function follow() {
    const { left, top } = app!.getBoundingClientRect();
    const grabbed = Math.min(press.x - box.left, 200);
    const toX = x - left - grabbed;
    const toY = y - top - (press.y - box.top);
    ghost.style.transform = `translate(${toX}px, ${toY}px) rotate(-1.5deg)`;
  }

  /** On a button that turns the page, or at that edge, resting is pressing. */
  function rest(below: Element | null) {
    const { left, right } = app!.getBoundingClientRect();
    const way = x < left + BRINK ? "back" : x > right - BRINK ? "on" : null;
    const on =
      below?.closest<HTMLElement>("[data-turns]") ??
      app!.querySelector<HTMLElement>(`[data-turns="${way}"]`);
    if (resting?.on === on) return;
    clearTimeout(resting?.timer);
    if (on === null) {
      resting = null;
      return;
    }
    const turn = () => {
      on.click();
      resting = { on, timer: setTimeout(turn, REST * 1.6) };
    };
    resting = { on, timer: setTimeout(turn, REST) };
  }

  function look() {
    const below = document.elementFromPoint(x, y);
    mover.aimAt(app!.contains(below) ? keyBelow(below) : null);
    rest(below);
  }

  /** Each frame, also while the pointer rests at an edge or the page changes. */
  function tick() {
    const { top, bottom } = scroller!.getBoundingClientRect();
    const covered = scroller!.querySelector(".mh-top")?.clientHeight ?? 0;
    const above = top + covered + EDGE - y;
    const below = y - (bottom - EDGE);
    const depth = Math.max(above, below);
    // What the pointer rests on stays where it is.
    if (depth > 0 && y > top + covered && resting === null) {
      const step = Math.ceil((Math.min(depth, EDGE) / EDGE) * FASTEST);
      scroller!.scrollTop += above > 0 ? -step : step;
    }
    look();
    frame = requestAnimationFrame(tick);
  }

  function onMove(event: PointerEvent) {
    if (event.pointerId !== pointerId) return;
    // The button was let go where nobody could hear it.
    if (event.buttons === 0) return onCancel();
    ({ clientX: x, clientY: y } = event);
    if (!isDragging) {
      if (Math.hypot(x - press.x, y - press.y) < FAR_ENOUGH) return;
      if (!mover.pickUp(id, "drag")) {
        // It has said why.
        end();
        window.addEventListener("pointerup", swallowClick, { once: true });
        return;
      }
      isDragging = true;
      lift();
      tick();
    }
    follow();
  }
  function onUp(event: PointerEvent) {
    if (event.pointerId !== pointerId) return;
    if (!isDragging) return end();
    swallowClick();
    look();
    end();
    void mover.drop();
  }
  function onCancel(event?: Event) {
    // Another finger's or pen's is none of ours.
    if (event instanceof PointerEvent && event.pointerId !== pointerId) return;
    end();
    if (mover.held()?.how === "drag") mover.cancel();
  }
  /** Escape, or somebody has taken it away. */
  const unsubscribe = mover.subscribe(() => {
    if (!isDragging || mover.held()?.id === id) return;
    end();
    window.addEventListener("pointerup", swallowClick, { once: true });
  });

  function end() {
    cancelAnimationFrame(frame);
    clearTimeout(resting?.timer);
    unsubscribe();
    layer.remove();
    delete app!.dataset.dragging;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
    window.removeEventListener("blur", onCancel);
  }
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("blur", onCancel);
}
