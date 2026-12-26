/** Giving a post another slot, with a way back. */
import { useCallback } from "react";
import type { Answering, PostDoc, Ready, SlotChoice } from "./newsroom.js";
import { plannedSays, swappedSays, undoneSays } from "./said.js";
import { slotOf, titleOf } from "./standing.js";
import { useAct, useLatest, useReady, useRoom } from "./use-newsroom.js";
import { wayBack, whyNoSwapBack, type PlanMove } from "./way-back.js";

const dateOf = (at: number | null) => (at === null ? null : new Date(at));

const refused = (message: string) =>
  ({ ok: false, error: { code: "REFUSED", message } }) as const;

/** The post as it is now. */
const fresh = (post: PostDoc, { posts }: Pick<Ready, "posts">): PostDoc =>
  posts.find(({ id }) => id === post.id) ?? post;

export function usePlan() {
  const { actions, offset } = useReady();
  const latest = useLatest();
  const room = useRoom();
  const { act, isBusy } = useAct();

  const back = useCallback(
    async (move: PlanMove): Answering => {
      const ready = latest();
      if (ready.status !== "ready") return actions.unschedule(move.before.id);
      const way = wayBack(move, ready, Date.now() + ready.offset);
      switch (way.kind) {
        case "stay":
          return refused(way.why);
        case "unschedule":
          return actions.unschedule(move.before.id);
        case "schedule":
          return actions.schedule(move.before.id, way.slot);
      }
    },
    [actions, latest],
  );

  const moveTo = useCallback(
    (post: PostDoc, slot: SlotChoice) => {
      const to = slot.at.getTime();
      const move = { before: post, to, movedAt: Date.now() + offset };
      return act(() => actions.schedule(post.id, slot), {
        done: (_, ready, moment) =>
          plannedSays(fresh(post, ready), room, moment),
        undo: () => back(move),
        undone: (ready) => undoneSays(fresh(post, ready)),
      });
    },
    [act, actions, offset, back, room],
  );

  /** The two trade their slots. If the first has none, the other loses its own. */
  const swap = useCallback(
    (post: PostDoc, other: PostDoc) => {
      const times = { at: slotOf(post.state), otherAt: slotOf(other.state) };
      const seen = { at: dateOf(times.at), otherAt: dateOf(times.otherAt) };
      return act(() => actions.swapSlots(post.id, other.id, seen), {
        done: (_, ready, moment) =>
          swappedSays(fresh(post, ready), fresh(other, ready), room, moment),
        undo: async () => {
          const why = whyNoSwapBack(times, Date.now() + offset);
          // The other way round, so that who had no slot has none again.
          return why === null
            ? actions.swapSlots(other.id, post.id, seen)
            : refused(why);
        },
        undone: (ready) => undoneSays(fresh(post, ready)),
      });
    },
    [act, actions, offset, room],
  );

  const takeOff = useCallback(
    (post: PostDoc) => {
      const move = { before: post, to: null, movedAt: Date.now() + offset };
      return act(() => actions.unschedule(post.id), {
        done: `“${titleOf(post)}” has no slot now.`,
        undo: () => back(move),
        undone: (ready) => undoneSays(fresh(post, ready)),
      });
    },
    [act, actions, offset, back],
  );
  return { moveTo, swap, takeOff, isBusy };
}
