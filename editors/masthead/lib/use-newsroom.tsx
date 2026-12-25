/** How views get at the newsroom: what there is, what time it is, what to do. */
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useToaster } from "../ui/Toasts.js";
import { createClock, type Clock } from "./clock.js";
import type {
  Answer,
  Answering,
  Newsroom,
  Ready,
  Refusal,
  Snapshot,
} from "./newsroom.js";
import { roomOf, type Room } from "./room.js";
import { MINUTE } from "./time.js";

interface Desk {
  ready: Ready;
  room: Room;
  clock: Clock;
}

const DeskContext = createContext<Desk | null>(null);

export const useSnapshot = (newsroom: Newsroom): Snapshot =>
  useSyncExternalStore(
    useCallback((onChange) => newsroom.subscribe(onChange), [newsroom]),
    () => newsroom.snapshot(),
  );

export function ReadyProvider({
  ready,
  children,
}: {
  ready: Ready;
  children: ReactNode;
}) {
  const { publication, me, rules, modules, offset } = ready;
  const room = useMemo(
    () => roomOf({ publication, me, rules, modules }),
    [publication, me, rules, modules],
  );
  const clock = useMemo(() => createClock(offset), [offset]);
  const desk = useMemo(() => ({ ready, room, clock }), [ready, room, clock]);
  return <DeskContext value={desk}>{children}</DeskContext>;
}

function useDesk(): Desk {
  const desk = useContext(DeskContext);
  if (!desk) throw new Error("This part of the app needs a <ReadyProvider>.");
  return desk;
}

/** The posts, the publication, who one is, and `actions`. */
export const useReady = (): Ready => useDesk().ready;

/** Names, times and rules, for sentences. */
export const useRoom = (): Room => useDesk().room;

function useTime(step: number): number {
  const { clock } = useDesk();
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
  /** What to say once it is done. */
  done?: string | ((value: T) => string);
  /** How to take it back. Leave it out where the documents have no way back. */
  undo?: (value: T) => Answering<unknown>;
  /** Shows the refusal where it belongs. Without it, a toast does. */
  refused?: (refusal: Refusal) => void;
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
 * true until the answer is there.
 */
export function useAct() {
  const { say } = useToaster();
  const [isBusy, setBusy] = useState(false);
  const act = useCallback(
    async <T,>(
      task: () => Answering<T>,
      { done, undo, refused }: ActOptions<T> = {},
    ): Promise<Answer<T>> => {
      const refuse = (refusal: Refusal) =>
        say({ text: refusal.message, isRefusal: true });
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
          if (ended.ok) say({ text: "Undone." });
          else refuse(ended.error);
        };
        say({
          text: typeof done === "function" ? done(value) : done,
          undo: undo && (() => void takeBack(undo(value))),
        });
      }
      return answer;
    },
    [say],
  );
  return { act, isBusy };
}
