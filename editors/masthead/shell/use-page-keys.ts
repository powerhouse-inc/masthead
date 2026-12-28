/** Page Down turns the page, also while the focus is in the sidebar beside it. */
import { useEffect, type RefObject } from "react";

/** As browsers do it: something of the last page stays in sight. */
const STEP = 0.875;

export function usePageKeys(
  app: RefObject<HTMLElement | null>,
  scroller: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    const root = app.current;
    function onKeyDown(event: KeyboardEvent) {
      const { target, key, ctrlKey, metaKey, altKey, shiftKey } = event;
      const page = scroller.current;
      if (!page || ctrlKey || metaKey || altKey || shiftKey) return;
      if (event.defaultPrevented || !(target instanceof Element)) return;
      // In the page and in what lies over it, the browser does it by itself.
      if (target.closest(".mh-app, [popover]")) return;
      const by = page.clientHeight * STEP;
      const to: Record<string, number> = {
        PageDown: page.scrollTop + by,
        PageUp: page.scrollTop - by,
        Home: 0,
        End: page.scrollHeight,
      };
      if (!(key in to)) return;
      event.preventDefault();
      page.scrollTo({ top: to[key] });
    }
    root?.addEventListener("keydown", onKeyDown);
    return () => root?.removeEventListener("keydown", onKeyDown);
  }, [app, scroller]);
}
