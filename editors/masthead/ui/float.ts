/** Where something that floats goes, next to what opened it. */

const EDGE = 12;
const GAP = 8;

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
interface Size {
  width: number;
  height: number;
}

/**
 * Below the anchor and inside the window, or above it where there is more room.
 * `align` says which edges or middles are in line.
 */
export function placeBeside(
  anchor: Box,
  { width, height }: Size,
  window: Size,
  align: "start" | "center" | "end",
): { left: number; top: number } {
  const wanted = {
    start: anchor.left,
    center: (anchor.left + anchor.right - width) / 2,
    end: anchor.right - width,
  }[align];
  const left = Math.max(EDGE, Math.min(wanted, window.width - width - EDGE));
  const below = anchor.bottom + GAP;
  const above = anchor.top - GAP - height;
  const isTooLow = below + height > window.height - EDGE;
  const top =
    isTooLow && above >= EDGE
      ? above
      : Math.max(EDGE, Math.min(below, window.height - height - EDGE));
  return { left, top };
}

/** Moves the floating element to its place. It has to be shown already. */
export function moveBeside(
  floating: HTMLElement,
  anchor: Element,
  align: "start" | "center" | "end",
) {
  const { left, top } = placeBeside(
    anchor.getBoundingClientRect(),
    { width: floating.offsetWidth, height: floating.offsetHeight },
    { width: window.innerWidth, height: window.innerHeight },
    align,
  );
  floating.style.left = `${left}px`;
  floating.style.top = `${top}px`;
}
