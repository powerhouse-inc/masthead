/** How views get at the newsroom: what there is, what time it is, what to do. */
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
  type Context,
  type ReactNode,
} from "react";
import { WaitsContext } from "../ui/Button.js";
import { useToaster } from "../ui/Toasts.js";
import { createClock, type Clock } from "./clock.js";
import { whyWait } from "./looking.js";
import type {
  Answer,
  Answering,
  Newsroom,
  PostDoc,
  Ready,
  Refusal,
  Snapshot,
} from "./newsroom.js";
import { roomOf, type Room } from "./room.js";
import { undoneFor } from "./said.js";
import { quoted } from "./standing.js";
import { MINUTE } from "./time.js";

/**
 * Three contexts, since posts change all the time, and names, rules and the
 * clock hardly ever. What reads only those isn't drawn again for each post.
 */
interface Desk {
  ready: Ready;
  /** What there is at this moment, not when the view was drawn. */
  latest: () => Snapshot;
}

const DeskContext = createContext<Desk | null>(null);
const RoomContext = createContext<Room | null>(null);
const ClockContext = createContext<Clock | null>(null);

export const useSnapshot = (newsroom: Newsroom): Snapshot =>
  useSyncExternalStore(
    useCallback((onChange) => newsroom.subscribe(onChange), [newsroom]),
    () => newsroom.snapshot(),
  );

/** The same object as long as nothing in it has changed. For small ones. */
function useSteady<T>(value: T): T {
  const [kept, setKept] = useState(value);
  if (kept === value) return value;
  if (JSON.stringify(kept) === JSON.stringify(value)) return kept;
  setKept(value);
  return value;
}

export function ReadyProvider({
  newsroom,
  ready,
  children,
}: {
  newsroom: Newsroom;
  ready: Ready;
  children: ReactNode;
}) {
  const { publication, modules, offset } = ready;
  const { id, state } = publication;
  const me = useSteady(ready.me);
  const rules = useSteady(ready.rules);
  const room = useMemo(
    () => roomOf({ publication: { id, state }, me, rules, modules }),
    [id, state, me, rules, modules],
  );
  const latest = useCallback(() => newsroom.snapshot(), [newsroom]);
  const clock = useMemo(
    () =>
      createClock(offset, () => {
        const now = latest();
        if (now.status === "ready") now.syncTime();
      }),
    [offset, latest],
  );
  const desk = useMemo(() => ({ ready, latest }), [ready, latest]);
  return (
    <ClockContext value={clock}>
      <RoomContext value={room}>
        <DeskContext value={desk}>
          <WaitsContext value={whyWait(ready)}>{children}</WaitsContext>
        </DeskContext>
      </RoomContext>
    </ClockContext>
  );
}

function useProvided<T>(context: Context<T | null>): T {
  const provided = useContext(context);
  if (!provided) {
    throw new Error("This part of the app needs a <ReadyProvider>.");
  }
  return provided;
}
const useDesk = () => useProvided(DeskContext);

/** The posts, the publication, who one is, and `actions`. */
export const useReady = (): Ready => useDesk().ready;

/** What there is at this moment, for what goes on after the screen was drawn. */
export const useLatest = (): (() => Snapshot) => useDesk().latest;

/** Names, times and rules, for sentences. */
export const useRoom = (): Room => useProvided(RoomContext);

function useTime(step: number): number {
  const clock = useProvided(ClockContext);
  return useSyncExternalStore(
    clock.subscribe,
    () => Math.floor(clock.now() / step) * step,
  );
}

/** The time, drawn again every second. Only for what counts down. */
export const useSecond = (): number => useTime(1000);
/** The time, drawn again every minute. */
export const useMinute = (): number => useTime(MINUTE);

export interface ActOptions<T> {
  /**
   * What to say once it is done. `ready` holds the change already, and `now` is
   * that moment to the millisecond.
   */
  done?: string | ((value: T, ready: Ready, now: number) => string);
  /** How to take it back. Leave it out where the documents have no way back. */
  undo?: (value: T) => Answering<unknown>;
  /** False if there turned out to be no way back. */
  mayUndo?: (value: T) => boolean;
  /** What to say after that, instead of `Undone.` `ready` holds it already. */
  undone?: (ready: Ready) => string;
  /** Whose name stands before a refusal in a toast, if not the hook's. */
  about?: PostDoc;
  /** Shows the refusal where it belongs. Without it, a toast does. */
  refused?: (refusal: Refusal) => void;
}

/** With the first thing that stands in the way, where there are several. */
export const wordsOf = (refusal: Refusal): string =>
  "problems" in refusal && refusal.problems.length > 0
    ? `${refusal.message} ${refusal.problems[0].message}`
    : refusal.message;

/** The same for a toast, which may outlive the page of the post it is about. */
export function refusalSays(refusal: Refusal, about?: PostDoc): string {
  const words = wordsOf(refusal);
  return about === undefined || words.includes(quoted(about))
    ? words
    : `${quoted(about)}: ${words}`;
}

/** Actions don't throw. If one does, nobody should wait for it forever. */
const BROKEN = {
  ok: false,
  error: {
    code: "FAILED",
    message: "Something went wrong. Reload the page and try again.",
  },
} as const;

/**
 * Runs an action, says how it ended and offers to take it back. `isBusy` is
 * true until the answer is there. `of` is the post that all of it is about, if
 * it is about one.
 */
export function useAct(of?: PostDoc) {
  const { say } = useToaster();
  const { latest } = useDesk();
  const clock = useProvided(ClockContext);
  const [isBusy, setBusy] = useState(false);
  const act = useCallback(
    async <T,>(
      task: () => Answering<T>,
      { done, undo, mayUndo, undone, about = of, refused }: ActOptions<T> = {},
    ): Promise<Answer<T>> => {
      const refuse = (refusal: Refusal) =>
        say({ text: refusalSays(refusal, about), isRefusal: true });
      setBusy(true);
      const answer = await task().catch(() => BROKEN);
      setBusy(false);
      if (!answer.ok) {
        (refused ?? refuse)(answer.error);
        return answer;
      }
      const { value } = answer;
      if (done !== undefined) {
        const takeBack = async (back: Answering<unknown>) => {
          const ended = await back;
          const now = latest();
          if (!ended.ok) refuse(ended.error);
          else if (undone && now.status === "ready") say({ text: undone(now) });
          else {
            const posts = now.status === "ready" ? now.posts : [];
            const post = posts.find(({ id }) => id === about?.id) ?? about;
            say({ text: post ? undoneFor(quoted(post)) : "Undone." });
          }
        };
        const ready = latest();
        // Without a snapshot there is nobody left to tell.
        if (ready.status !== "ready") return answer;
        say({
          text:
            typeof done === "function" ? done(value, ready, clock.now()) : done,
          undo:
            undo && mayUndo?.(value) !== false
              ? () => void takeBack(undo(value))
              : undefined,
        });
      }
      return answer;
    },
    [say, latest, clock, of],
  );
  return { act, isBusy };
}
