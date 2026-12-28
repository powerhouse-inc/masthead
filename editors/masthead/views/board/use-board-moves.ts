/** Moves posts from column to column: the one action that each move means. */
import { whyStill } from "../../lib/looking.js";
import { useCallback, useMemo, useState } from "react";
import {
  goneOnSays,
  movedSays,
  sureOf,
  wayBack,
  type WayBack,
} from "../../lib/board-after.js";
import { boardRules, type BoardMove } from "../../lib/board-moves.js";
import { columnOf, type Column } from "../../lib/board.js";
import type { MoveRules } from "../../lib/moving.js";
import type { Answering, PostDoc } from "../../lib/newsroom.js";
import { seenIn, stepSeen } from "../../lib/revision.js";
import {
  useAct,
  useLatest,
  useMinute,
  useReady,
  useRoom,
} from "../../lib/use-newsroom.js";
import { usePlan } from "../../lib/use-plan.js";

/** What a drop has opened instead of doing it at once. */
export type Opened =
  /** The text, to approve it or to ask for changes. */
  | { kind: "read"; postId: string; asks: boolean }
  /** A question, because something would be lost for good. */
  | { kind: "sure"; postId: string; to: Column };

/** What has just been moved, and where to. */
export interface Moved {
  postId: string;
  to: Column;
}

export function useBoardMoves(perRow: number) {
  const ready = useReady();
  const { posts, actions } = ready;
  const waits = whyStill(ready);
  const room = useRoom();
  const now = useMinute();
  const latest = useLatest();
  const { act } = useAct();
  const { moveTo: plan } = usePlan();
  const [opened, setOpened] = useState<Opened | null>(null);
  const [moved, setMoved] = useState<Moved | null>(null);

  /** Undo is for what the move has done, and not for what others did since. */
  const takeBack = useCallback(
    async (back: WayBack, left: PostDoc): Answering => {
      const { id, state } = left;
      const ready = latest();
      const isNow =
        ready.status === "ready"
          ? ready.posts.find((post) => post.id === id)
          : undefined;
      const message = isNow ? goneOnSays(left, isNow) : null;
      if (message !== null) {
        return { ok: false, error: { code: "REFUSED", message } };
      }
      return back === "withdraw" || back === "archive"
        ? actions[back](id, stepSeen(state))
        : back === "submit"
          ? actions.submit(id, seenIn(state))
          : actions.restore(id);
    },
    [actions, latest],
  );

  const carryOut = useCallback(
    async (post: PostDoc, move: BoardMove): Promise<boolean> => {
      const { id, state } = post;
      if (move.kind === "schedule") {
        const { at, slotId } = move;
        return (await plan(post, { at: new Date(at), slotId })).ok;
      }
      const task = (): Answering => {
        switch (move.kind) {
          case "withdraw":
          case "resubmit":
          case "archive":
            return actions[move.kind](id, stepSeen(state));
          case "submit":
            return actions.submit(id, seenIn(state));
          case "restore":
            return actions.restore(id);
          default:
            throw new Error(`${move.kind} is nothing to carry out.`);
        }
      };
      const back = wayBack(post, move, room);
      let left = post;
      const answer = await act(task, {
        about: post,
        done(_, ready, moment) {
          left = ready.posts.find((one) => one.id === id) ?? post;
          return movedSays(move, left, room, moment);
        },
        undo: back === null ? undefined : () => takeBack(back, left),
      });
      if (answer.ok) setMoved({ postId: id, to: columnOf(left.state) });
      return answer.ok;
    },
    [act, actions, plan, room, takeBack],
  );

  const rules = useMemo(() => {
    const board = boardRules(posts, room, now, waits, perRow);
    async function drop(id: string, key: string): Promise<boolean> {
      const post = posts.find((one) => one.id === id);
      const move = board.moveTo(id, key);
      if (!post || !move) return false;
      if (move.kind === "stay") return true;
      if (move.kind === "approve" || move.kind === "ask") {
        setOpened({ kind: "read", postId: id, asks: move.kind === "ask" });
        return false;
      }
      if (sureOf(post, move, room, now) !== null) {
        setOpened({ kind: "sure", postId: id, to: key as Column });
        return false;
      }
      return carryOut(post, move);
    }
    return { ...board, drop } satisfies MoveRules;
  }, [posts, room, now, waits, perRow, carryOut]);

  const close = useCallback(() => setOpened(null), []);
  return { rules, opened, moved, close, carryOut };
}

export type BoardMoves = ReturnType<typeof useBoardMoves>;
