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
import { outOf, shownIn, watchOut, type Payoff } from "./payoff.js";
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
  /** The post that is out since a moment ago: the band holds for it. */
  payoff: Payoff | null;
  /** The card that still hangs at "now", though its time has come. */
  leaving: Leaving | null;
  /** The last minute before something leaves, and while it does. */
  isMoment: boolean;
}

export interface Leaving {
  post: PostDoc;
  at: number;
  /** It is out, and its card goes. */
  isGone: boolean;
  /** Nothing takes the card's place before it is gone. */
  holdsPlace: boolean;
}

/** So long a card takes to go: see `mh-leave` in ui/run.css. */
const GOING = 2000;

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

/** What went out while somebody was there to see it. */
function usePayoff(now: number): Payoff | null {
  const { posts, online } = useReady();
  const [watch, setWatch] = useState(() => watchOut(null, posts, now, false));
  const next = watchOut(watch, posts, now, online && !document.hidden);
  if (next !== watch) setWatch(next);
  return shownIn(next, posts, now);
}

/** From the moment that a post is due until it is gone. Not for its teasers. */
function leavingNow(
  live: Live | null,
  payoff: Payoff | null,
  now: number,
): Leaving | null {
  if (payoff) {
    const { post, out, since } = payoff;
    const holdsPlace = now - since < GOING;
    return { post, at: out.at, isGone: true, holdsPlace };
  }
  const isGoing = live?.state === "due" || live?.state === "sending";
  if (!live || !isGoing || live.item?.kind === "teaser") return null;
  const { post, at } = live;
  return outOf(post.state)
    ? null
    : { post, at, isGone: false, holdsPlace: true };
}

/** For the browser's tab: how long, and what, and that it stays if it does. */
function titleFor(
  items: readonly RunItem[],
  live: Live | null,
  payoff: Payoff | null,
  now: number,
) {
  if (payoff) return `It’s out: ${titleOf(payoff.post)}`;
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
  const payoff = usePayoff(now);
  const leaving = leavingNow(live, payoff, now);
  const next = items.at(0);
  const isMoment =
    payoff !== null ||
    live?.state === "due" ||
    live?.state === "sending" ||
    (next !== undefined && next.isSure && next.at - now < MINUTE);

  // The browser's tab counts down, too.
  const name = publication.state.name ?? "Masthead";
  const words = titleFor(items, live, payoff, now);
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
    <RunContext value={{ now, items, live, payoff, leaving, isMoment }}>
      {children}
    </RunContext>
  );
}
