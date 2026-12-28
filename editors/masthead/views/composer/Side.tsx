/** The preview and the review, in the order in which somebody needs them. */
import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

/**
 * They change places in the page itself, so the keyboard and a screen reader go
 * the way that one sees. Both stay as they are: nothing in them is made anew.
 */
export function Side({
  isReviewFirst,
  preview,
  review,
}: {
  isReviewFirst: boolean;
  preview: ReactNode;
  review: ReactNode;
}) {
  const side = useRef<HTMLDivElement>(null);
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
    // By then the focus has also left a button that is gone.
    const frame = requestAnimationFrame(() => {
      const { activeElement } = document;
      if (activeElement && side.current?.contains(activeElement)) {
        activeElement.scrollIntoView({ block: "nearest" });
      }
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
      {isReviewFirst ? [second, first] : [first, second]}
    </div>
  );
}
