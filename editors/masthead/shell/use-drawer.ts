/** Whether the sidebar lies over the page. Back closes it, too. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { goTo } from "../lib/use-place.js";

/** Marks the drawer's step, for the page that comes after a reload. */
const STEP = "mhDrawer";
const stateNow = () => window.history.state as Record<string, unknown> | null;

export interface DrawerDoor {
  isOpen: boolean;
  open: () => void;
  close: () => void;
  /** To a screen. Back leads to the one before, and not to the open drawer. */
  leaveFor: (href: string) => void;
}

/**
 * While it is open, it has a step of its own in the browser's history, with the
 * same address. Back takes that step, and so does closing it in another way.
 */
export function useDrawer(): DrawerDoor {
  const [isOpen, setOpen] = useState(false);
  const hasStep = useRef(false);

  // Reloaded while it was open: it is closed now, and its step goes as well.
  useEffect(() => {
    const { [STEP]: isLeft, ...state } = stateNow() ?? {};
    if (!isLeft || hasStep.current) return;
    window.history.replaceState(state, "");
    window.history.back();
  }, []);

  const open = useCallback(() => {
    if (!hasStep.current) {
      window.history.pushState({ ...stateNow(), [STEP]: true }, "");
      hasStep.current = true;
    }
    setOpen(true);
  }, []);
  const close = useCallback(() => {
    setOpen(false);
    if (!hasStep.current) return;
    hasStep.current = false;
    window.history.back();
  }, []);
  const leaveFor = useCallback(
    (href: string) => {
      if (href === window.location.hash) return close();
      hasStep.current = false;
      setOpen(false);
      goTo(href, true);
    },
    [close],
  );

  useEffect(() => {
    function onBack() {
      hasStep.current = false;
      setOpen(false);
    }
    if (!isOpen) return;
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, [isOpen]);

  return useMemo(
    () => ({ isOpen, open, close, leaveFor }),
    [isOpen, open, close, leaveFor],
  );
}
