/**
 * Lets cards glide to their new places when a post changes its column, so one
 * sees where it went and who makes room, also if a colleague moved it.
 *
 * A class, because only `getSnapshotBeforeUpdate` can measure where the cards
 * are right before React moves them.
 */
import { Component, createRef, type ReactNode } from "react";
import { isCalm } from "../../lib/use-place.js";

interface Spot {
  x: number;
  y: number;
  column: string | undefined;
}

export interface GlideProps {
  /** Changes whenever a card changes its place, and for nothing else. */
  order: string;
  /** Changes when other posts are shown. Then nothing glides. */
  view: string;
  className: string;
  children: ReactNode;
}

const TIMING = { duration: 320, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" };
/** Further than this, one couldn't follow it. */
const FAR = 1600;

export class Glide extends Component<GlideProps> {
  private readonly area = createRef<HTMLDivElement>();

  private spots(): Map<string, Spot> {
    const spots = new Map<string, Spot>();
    const area = this.area.current;
    const corner = area?.getBoundingClientRect();
    if (!area || !corner) return spots;
    for (const card of area.querySelectorAll<HTMLElement>("[data-movable]")) {
      const { left, top } = card.getBoundingClientRect();
      const column = card.closest<HTMLElement>("[data-step]")?.dataset.step;
      const id = card.dataset.movable ?? "";
      spots.set(id, { x: left - corner.left, y: top - corner.top, column });
    }
    return spots;
  }

  override getSnapshotBeforeUpdate({ order, view }: GlideProps) {
    const isSame = order === this.props.order || view !== this.props.view;
    return isSame || isCalm() || document.hidden ? null : this.spots();
  }

  override componentDidUpdate(
    _props: GlideProps,
    _state: unknown,
    before: Map<string, Spot> | null,
  ) {
    if (before === null) return;
    const after = this.spots();
    for (const [id, to] of after) {
      const card = this.area.current?.querySelector<HTMLElement>(
        `[data-movable="${CSS.escape(id)}"]`,
      );
      // What one has just moved oneself is where one has put it, and says so.
      if (!card || card.dataset.landed !== undefined) continue;
      const from = before.get(id);
      if (!from) {
        card.animate([{ opacity: 0 }, { opacity: 1 }], TIMING);
        continue;
      }
      const [x, y] = [from.x - to.x, from.y - to.y];
      if (Math.hypot(x, y) < 1) continue;
      const hasMoved = from.column !== to.column;
      if (Math.hypot(x, y) < FAR) {
        const zIndex = hasMoved ? "4" : "auto";
        card.animate(
          [
            { transform: `translate(${x}px, ${y}px)`, zIndex },
            { transform: "none", zIndex },
          ],
          TIMING,
        );
      }
      if (hasMoved) card.animate(FLASH, { duration: 1400, delay: 200 });
    }
  }

  override render() {
    const { className, children } = this.props;
    return (
      <div ref={this.area} className={className}>
        {children}
      </div>
    );
  }
}

const FLASH = [
  { boxShadow: "0 0 0 9px var(--mh-slab)" },
  { boxShadow: "0 0 0 0 transparent" },
];
