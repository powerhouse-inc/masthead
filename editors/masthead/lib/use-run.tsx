/** The run sheet as it is this second, shared by all that show it. */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { liveNow, runSheet, type Live, type RunItem } from "./runsheet.js";
import { titleOf } from "./standing.js";
import { countdown, MINUTE } from "./time.js";
import { useReady, useRoom, useSecond } from "./use-newsroom.js";

export interface Run {
  now: number;
  /** What leaves from now on, the next one first. */
  items: readonly RunItem[];
  /** The post that is going out at this moment, or should be. */
  live: Live | null;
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

/** What leaves now, and for a moment after a send, how it went. */
function useLive(items: readonly RunItem[], now: number): Live | null {
  const { posts } = useReady();
  const [shown, setShown] = useState({ id: "", at: 0, until: 0 });
  const live = liveNow(items, posts, now);
  if (live?.state === "sending") {
    const { post, at } = live;
    const until = now + LINGER;
    if (shown.id !== post.id || shown.until < until) {
      setShown({ id: post.id, at, until });
    }
  }
  if (live || now >= shown.until) return live;
  const post = posts.find(({ id }) => id === shown.id);
  return post ? { post, state: "sending", at: shown.at, item: null } : null;
}

/** For the browser's tab: how long, and what, and that it stays if it does. */
function titleFor(items: readonly RunItem[], live: Live | null, now: number) {
  if (live) {
    const held = live.state === "held" ? "Held up: " : "";
    return `00:00 ${held}${titleOf(live.post)}`;
  }
  const next = items.at(0);
  if (!next) return null;
  const held = next.isSure
    ? ""
    : next.isApproved
      ? "Held up: "
      : "Not approved: ";
  return `${countdown(next.at - now)} ${held}${titleOf(next.post)}`;
}

export function RunProvider({ children }: { children: ReactNode }) {
  const { posts, publication } = useReady();
  const room = useRoom();
  const now = useSecond();
  const all = useMemo(() => runSheet(posts, room), [posts, room]);
  /** Changes only when something has become due. */
  const passed = all.filter(({ at }) => at <= now).length;
  const items = useMemo(() => all.slice(passed), [all, passed]);
  const live = useLive(all, now);
  const next = items.at(0);
  const isMoment =
    live?.state === "due" ||
    live?.state === "sending" ||
    (next !== undefined && next.isSure && next.at - now < MINUTE);

  // The browser's tab counts down, too.
  const name = publication.state.name ?? "Masthead";
  const words = titleFor(items, live, now);
  const title = words === null ? name : `${words}, ${name}`;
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
