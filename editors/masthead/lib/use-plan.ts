/** Giving a post another slot, with a way back. */
import { useCallback } from "react";
import type { Answering, PostDoc, Ready, SlotChoice } from "./newsroom.js";
import { plannedSays, swappedSays, undoneSays } from "./said.js";
import { quoted, slotOf } from "./standing.js";
import { useInbox } from "./use-inbox.js";
import { useAct, useLatest, useReady, useRoom } from "./use-newsroom.js";
import { wayBack, whyNoSwapBack, type PlanMove } from "./way-back.js";

const dateOf = (at: number | null) => (at === null ? null : new Date(at));

const refused = (message: string) =>
  ({ ok: false, error: { code: "REFUSED", message } }) as const;

/** Somebody has thought better of it, so nothing has happened. */
const LEFT = {
  ok: false,
  error: { code: "CANCELLED", message: "It stays where it is." },
} as const;

/** The post as it is now. */
const fresh = (post: PostDoc, { posts }: Pick<Ready, "posts">): PostDoc =>
  posts.find(({ id }) => id === post.id) ?? post;

export function usePlan() {
  const { actions, offset } = useReady();
  const latest = useLatest();
  const room = useRoom();
  const { act, isBusy } = useAct();
  const inbox = useInbox();

  /**
   * Asks if an email goes out by that without anybody doing any more. `told`:
   * the posts of which the person has read already whom they reach.
   */
  const isWanted = useCallback(
    async (
      slots: readonly { postId: string; at: number | null }[],
      told: readonly string[] = [],
    ) => {
      for (const { postId, at } of slots) {
        if (at === null || told.includes(postId)) continue;
        if (!(await inbox(postId, { is: "plan", at }))) return false;
      }
      return true;
    },
    [inbox],
  );

  const back = useCallback(
    async (move: PlanMove): Answering => {
      const { id: postId } = move.before;
      const find = () => {
        const ready = latest();
        return ready.status === "ready"
          ? wayBack(move, ready, Date.now() + ready.offset)
          : ({ kind: "unschedule" } as const);
      };
      let way = find();
      if (way.kind === "schedule") {
        // It may have been approved since.
        const at = way.slot.at.getTime();
        if (!(await isWanted([{ postId, at }]))) return LEFT;
        way = find();
      }
      switch (way.kind) {
        case "stay":
          return refused(way.why);
        case "unschedule":
          return actions.unschedule(postId);
        case "schedule":
          return actions.schedule(postId, way.slot);
      }
    },
    [actions, latest, isWanted],
  );

  const moveTo = useCallback(
    async (post: PostDoc, slot: SlotChoice, told?: readonly string[]) => {
      const to = slot.at.getTime();
      if (!(await isWanted([{ postId: post.id, at: to }], told))) return LEFT;
      const move = { before: post, to, movedAt: Date.now() + offset };
      return act(() => actions.schedule(post.id, slot), {
        about: post,
        done: (_, ready, moment) =>
          plannedSays(fresh(post, ready), room, moment),
        undo: () => back(move),
        undone: (ready) => undoneSays(fresh(post, ready)),
      });
    },
    [act, actions, offset, back, room, isWanted],
  );

  /** The two trade their slots. If the first has none, the other loses its own. */
  const swap = useCallback(
    async (post: PostDoc, other: PostDoc, told?: readonly string[]) => {
      const times = { at: slotOf(post.state), otherAt: slotOf(other.state) };
      const there = [
        { postId: post.id, at: times.otherAt },
        { postId: other.id, at: times.at },
      ];
      if (!(await isWanted(there, told))) return LEFT;
      const seen = { at: dateOf(times.at), otherAt: dateOf(times.otherAt) };
      return act(() => actions.swapSlots(post.id, other.id, seen), {
        about: post,
        done: (_, ready, moment) =>
          swappedSays(fresh(post, ready), fresh(other, ready), room, moment),
        undo: async () => {
          const here = [
            { postId: post.id, at: times.at },
            { postId: other.id, at: times.otherAt },
          ];
          const why = () => whyNoSwapBack(times, Date.now() + offset);
          if (why() === null && !(await isWanted(here))) return LEFT;
          const isOver = why();
          // The other way round, so that who had no slot has none again.
          return isOver === null
            ? actions.swapSlots(other.id, post.id, seen)
            : refused(isOver);
        },
        undone: (ready) => undoneSays(fresh(post, ready)),
      });
    },
    [act, actions, offset, room, isWanted],
  );

  const takeOff = useCallback(
    (post: PostDoc) => {
      const move = { before: post, to: null, movedAt: Date.now() + offset };
      return act(() => actions.unschedule(post.id), {
        about: post,
        done: `${quoted(post)} has no slot now.`,
        undo: () => back(move),
        undone: (ready) => undoneSays(fresh(post, ready)),
      });
    },
    [act, actions, offset, back],
  );
  return { moveTo, swap, takeOff, isBusy };
}
