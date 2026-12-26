/** Giving a post another slot, with a way back. */
import { useCallback } from "react";
import type { Answering, PostDoc, SlotChoice } from "./newsroom.js";
import { plannedSays, swappedSays } from "./said.js";
import { slotOf, titleOf } from "./standing.js";
import {
  useAct,
  useLatest,
  useMinute,
  useReady,
  useRoom,
} from "./use-newsroom.js";

const dateOf = (at: number | null) => (at === null ? null : new Date(at));

export function usePlan() {
  const { actions } = useReady();
  const latest = useLatest();
  const room = useRoom();
  const now = useMinute();
  const { act, isBusy } = useAct();

  /**
   * Puts the post back to where it was, but only from where it was put: a
   * colleague may have moved it on, and that isn't ours to undo.
   */
  const back = useCallback(
    async (post: PostDoc, from: number | null): Answering => {
      const ready = latest();
      const isNow =
        ready.status === "ready"
          ? ready.posts.find(({ id }) => id === post.id)
          : undefined;
      if (isNow && slotOf(isNow.state) !== from) {
        const message = `Somebody has moved “${titleOf(isNow)}” since, so it stays where it is.`;
        return { ok: false, error: { code: "REFUSED", message } };
      }
      const at = slotOf(post.state);
      const slotId = post.state.schedule?.slotId ?? undefined;
      return at === null || at <= now
        ? actions.unschedule(post.id)
        : actions.schedule(post.id, { at: new Date(at), slotId });
    },
    [actions, latest, now],
  );

  const moveTo = useCallback(
    (post: PostDoc, slot: SlotChoice) =>
      act(() => actions.schedule(post.id, slot), {
        done: (_, { posts }, moment) =>
          plannedSays(
            posts.find(({ id }) => id === post.id) ?? post,
            room,
            moment,
          ),
        undo: () => back(post, slot.at.getTime()),
      }),
    [act, actions, back, room],
  );

  /** The two trade their slots. If the first has none, the other loses its own. */
  const swap = useCallback(
    (post: PostDoc, other: PostDoc) => {
      const at = dateOf(slotOf(post.state));
      const otherAt = dateOf(slotOf(other.state));
      return act(() => actions.swapSlots(post.id, other.id, { at, otherAt }), {
        done: (_, { posts }, moment) => {
          const fresh = ({ id, ...old }: PostDoc) =>
            posts.find((one) => one.id === id) ?? { id, ...old };
          return swappedSays(fresh(post), fresh(other), room, moment);
        },
        // The other way round, so that who had no slot has none again.
        undo: () => actions.swapSlots(other.id, post.id, { at, otherAt }),
      });
    },
    [act, actions, room],
  );

  const takeOff = useCallback(
    (post: PostDoc) =>
      act(() => actions.unschedule(post.id), {
        done: `“${titleOf(post)}” has no slot now.`,
        undo: () => back(post, null),
      }),
    [act, actions, back],
  );
  return { moveTo, swap, takeOff, isBusy };
}
