/** Where one is on a long page of parts, and how to get to another one. */
import { useCallback, useEffect, useRef, useState } from "react";
import { isCalm } from "../../lib/use-place.js";

const partOf = (id: string) => document.getElementById(`part-${id}`);

export function useParts(ids: readonly string[], wanted: string | null) {
  /** The row of jumps, which stays below the band. */
  const nav = useRef<HTMLElement>(null);
  const [band, setBand] = useState(0);
  const [current, setCurrent] = useState(ids[0]);

  const scroller = () => nav.current?.closest(".mh-scroll") ?? null;
  /** What covers the top of the page. */
  const covered = () => {
    const top = scroller()?.querySelector(".mh-top")?.clientHeight ?? 0;
    return top + (nav.current?.offsetHeight ?? 0);
  };

  useEffect(() => {
    const top = scroller()?.querySelector(".mh-top");
    if (!top) return;
    const observer = new ResizeObserver(() => setBand(top.clientHeight));
    observer.observe(top);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const page = scroller();
    if (!page) return;
    function look() {
      const line = (page?.getBoundingClientRect().top ?? 0) + covered() + 24;
      const above = ids.filter(
        (id) => (partOf(id)?.getBoundingClientRect().top ?? line + 1) <= line,
      );
      setCurrent(above.at(-1) ?? ids[0]);
    }
    page.addEventListener("scroll", look, { passive: true });
    return () => page.removeEventListener("scroll", look);
  }, [ids]);

  /**
   * Brings a part up to below the jumps. `scrollIntoView` would push along
   * whatever else can be scrolled, such as the app itself in its frame.
   */
  const show = useCallback((id: string) => {
    const part = partOf(id);
    const page = scroller();
    if (!part || !page) return;
    const away =
      part.getBoundingClientRect().top - page.getBoundingClientRect().top;
    page.scrollTo({
      top: page.scrollTop + away - covered(),
      behavior: isCalm() ? "auto" : "smooth",
    });
    document.getElementById(`${id}-title`)?.focus({ preventScroll: true });
  }, []);

  // `#/settings/members` leads to that part, and a link there works, too.
  useEffect(() => {
    if (wanted !== null && ids.includes(wanted)) show(wanted);
  }, [ids, wanted, show]);

  // On a phone the row is wider than the screen, so it follows as well.
  useEffect(() => {
    const row = nav.current;
    const link = row?.querySelector<HTMLElement>("[aria-current]");
    if (!row || !link) return;
    row.scrollTo({ left: link.offsetLeft - row.clientWidth / 3 });
  }, [current]);

  return { nav, band, current, show };
}
