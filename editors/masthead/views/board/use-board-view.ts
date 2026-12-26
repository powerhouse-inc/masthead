/** What somebody has chosen to see on the board, kept in the address. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { hrefOfBoard, viewIn, type BoardView } from "../../lib/board-view.js";
import { turnTo } from "../../lib/use-place.js";

/** Browsers refuse a new address for each letter that somebody types. */
const PAUSE = 300;

export interface Chosen {
  view: BoardView;
  /** Shows something else. Back leads to the screen before, not through these. */
  show: (change: Partial<BoardView>) => void;
  /** Finds it at once. The address follows after a pause, or with `settle`. */
  type: (find: string) => void;
  settle: () => void;
}

export function useBoardView(search: string | undefined): Chosen {
  const inAddress = useMemo(() => viewIn(search), [search]);
  /** Null once the address has it. */
  const [typed, setTyped] = useState<string | null>(null);
  if (typed !== null && typed === inAddress.find) setTyped(null);
  const view = useMemo(
    () => (typed === null ? inAddress : { ...inAddress, find: typed }),
    [inAddress, typed],
  );
  const show = useCallback(
    (change: Partial<BoardView>) => {
      if (change.find !== undefined) setTyped(null);
      turnTo(hrefOfBoard({ ...view, ...change }));
    },
    [view],
  );
  const settle = useCallback(() => {
    if (typed !== null) show({});
  }, [typed, show]);
  useEffect(() => {
    if (typed === null) return;
    const timer = setTimeout(settle, PAUSE);
    return () => clearTimeout(timer);
  }, [typed, settle]);
  return { view, show, type: setTyped, settle };
}
