/** The run sheet as it is this second, shared by all that show it. */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { PostDoc } from "./newsroom.js";
import { runSheet, sendingNow, type RunItem } from "./runsheet.js";
import { titleOf } from "./standing.js";
import { countdown, MINUTE } from "./time.js";
import { useReady, useRoom, useSecond } from "./use-newsroom.js";

export interface Run {
  now: number;
  /** What leaves from now on, the next one first. */
  items: readonly RunItem[];
  /** The post that is going out at this moment. */
  live: PostDoc | null;
  /** The last minute before something leaves, and while it does. */
  isMoment: boolean;
}

const RunContext = createContext<Run | null>(null);

/** Drawn again every second, so use it only where something counts down. */
export function useRun(): Run {
  const run = useContext(RunContext);
  if (!run) throw new Error("useRun needs a <RunProvider>.");
  return run;
}

/** So long the result stays before the next countdown starts. */
const LINGER = 6000;

/** What is being sent, and for a moment after that, how it went. */
function useLive(posts: readonly PostDoc[], now: number): PostDoc | null {
  const [shown, setShown] = useState({ id: "", until: 0 });
  const id = sendingNow(posts, now)?.id;
  const until = now + LINGER;
  if (id !== undefined && (shown.id !== id || shown.until < until)) {
    setShown({ id, until });
  }
  if (now >= shown.until) return null;
  return posts.find((post) => post.id === shown.id) ?? null;
}

export function RunProvider({ children }: { children: ReactNode }) {
  const { posts, publication } = useReady();
  const room = useRoom();
  const now = useSecond();
  const planned = useMemo(() => runSheet(posts, room, 0), [posts, room]);
  const passed = planned.findIndex(({ at }) => at > now);
  const items = useMemo(
    () => (passed === -1 ? [] : planned.slice(passed)),
    [planned, passed],
  );
  const live = useLive(posts, now);
  const next = items.at(0);
  const isMoment =
    live !== null ||
    (next !== undefined && next.isSure && next.at - now < MINUTE);

  // The browser's tab counts down, too.
  const name = publication.state.name ?? "Masthead";
  const title = next
    ? `${countdown(next.at - now)} ${titleOf(next.post)}, ${name}`
    : name;
  useEffect(() => {
    const before = document.title;
    return () => {
      document.title = before;
    };
  }, []);
  useEffect(() => {
    document.title = title;
  }, [title]);

  return (
    <RunContext value={{ now, items, live, isMoment }}>{children}</RunContext>
  );
}
