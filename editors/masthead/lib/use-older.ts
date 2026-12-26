/** Gets the posts of long ago once somebody goes there. */
import { useEffect, useRef, useState } from "react";
import { DAY } from "./time.js";
import { useReady, wordsOf } from "./use-newsroom.js";

/** So much is there already when somebody turns back one page more. */
const AHEAD = 35 * DAY;

export interface Older {
  /** Whether all posts from that moment on are there. */
  isHere: boolean;
  /** Why they couldn't be loaded, or null. */
  why: string | null;
  retry: () => void;
}

export function useOlder(from: number): Older {
  const { older, online } = useReady();
  const [why, setWhy] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const isAsking = useRef(false);
  const since = older?.since ?? -Infinity;
  const load = older?.load;
  const isNeeded = from - AHEAD < since;
  useEffect(() => {
    if (!load || !isNeeded || !online || isAsking.current) return;
    isAsking.current = true;
    void load(from - 2 * AHEAD).then((answer) => {
      isAsking.current = false;
      setWhy(answer.ok ? null : wordsOf(answer.error));
      // Somebody may have gone further back meanwhile.
      if (answer.ok) setTries((count) => count + 1);
    });
  }, [load, isNeeded, online, from, tries]);
  return {
    isHere: from >= since,
    why: from >= since ? null : why,
    retry() {
      setWhy(null);
      setTries((count) => count + 1);
    },
  };
}
