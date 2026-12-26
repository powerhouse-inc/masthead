/** The hook around `edits.ts`. What is typed stays while screens change. */
import { useCallback, useState } from "react";
import { changedIn, theirsIn, typedInto, type Edits } from "./edits.js";
import { useReady } from "./use-newsroom.js";

/** In the page's memory only: a reload starts over. */
const kept = new Map<string, Edits<object>>();
const NONE = { typed: {}, from: {} };

export function useEdits<T extends object>(part: string, now: T) {
  const { publication, me } = useReady();
  const key = `${publication.id} ${me.id} ${part}`;
  const [edits, setEdits] = useState(() => (kept.get(key) ?? NONE) as Edits<T>);
  const put = useCallback(
    (next: Edits<T>) => {
      kept.set(key, next);
      setEdits(next);
    },
    [key],
  );
  const changed = changedIn(edits, now);
  return {
    /** What the form shows. */
    value: { ...now, ...edits.typed },
    changed,
    isChanged: Object.keys(changed).length > 0,
    theirs: theirsIn(edits, now),
    set: (change: Partial<T>) => put(typedInto(edits, now, change)),
    reset: () => put(NONE as Edits<T>),
  };
}
