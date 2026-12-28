/** The preview and the review, in the order in which somebody needs them. */
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { useHandsOff } from "./use-hands-off.js";

/**
 * They change places in the page itself, so the keyboard and a screen reader go
 * the way that one sees. Both stay as they are: nothing in them is made anew.
 *
 * **The order never changes under somebody's hand.** It is chosen when the post
 * is opened, and later only follows once nobody has a hand on either of them.
 */
export function Side({
  isStacked,
  isAsked,
  ai,
  preview,
  review,
}: {
  /** One lies below the other, in two columns. Elsewhere the preview is first. */
  isStacked: boolean;
  /** The review asks this person for something, which can't wait below. */
  isAsked: boolean;
  /** The AI, while it is open. Above both, wherever they stand. */
  ai: ReactNode;
  preview: ReactNode;
  review: ReactNode;
}) {
  const side = useRef<HTMLDivElement>(null);
  const isReviewFirst = useHandsOff(side, isAsked) && isStacked;
  const tops = useRef(new Map<Element, number>());
  useEffect(() => {
    const element = side.current;
    const known = tops.current;
    const onScroll = ({ target }: Event) => {
      if (target instanceof Element) known.set(target, target.scrollTop);
    };
    element?.addEventListener("scroll", onScroll, { capture: true });
    return () =>
      element?.removeEventListener("scroll", onScroll, { capture: true });
  }, []);
  // What is moved in the page starts at its top again. React sees to the focus.
  useLayoutEffect(() => {
    for (const [element, top] of tops.current) {
      if (!element.isConnected) tops.current.delete(element);
      else if (element !== side.current) element.scrollTo({ top });
    }
    // The focus is in it only if the width has changed. One that isn't seen, as
    // after a tap, must not pull the page along.
    const frame = requestAnimationFrame(() => {
      side.current
        ?.querySelector(":focus-visible")
        ?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [isReviewFirst]);

  const first = (
    <section key="preview" className="mh-cx-preview" aria-label="Preview">
      {preview}
    </section>
  );
  const second = (
    <aside key="review" className="mh-cx-review" aria-label="Review">
      {review}
    </aside>
  );
  return (
    <div ref={side} className="mh-side">
      {ai && <div className="mh-cx-ai">{ai}</div>}
      {isReviewFirst ? [second, first] : [first, second]}
    </div>
  );
}
