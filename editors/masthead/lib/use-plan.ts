/** Giving a post another slot, with a way back. */
import { useCallback } from "react";
import type { PostDoc, SlotChoice } from "./newsroom.js";
import { plannedSays } from "./said.js";
import { slotOf, titleOf } from "./standing.js";
import { useAct, useMinute, useReady, useRoom } from "./use-newsroom.js";

export function usePlan() {
  const { actions } = useReady();
  const room = useRoom();
  const now = useMinute();
  const { act, isBusy } = useAct();

  /** Puts the post back to where it was. */
  const back = useCallback(
    (post: PostDoc) => {
      const at = slotOf(post.state);
      const slotId = post.state.schedule?.slotId ?? undefined;
      return at === null || at <= now
        ? actions.unschedule(post.id)
        : actions.schedule(post.id, { at: new Date(at), slotId });
    },
    [actions, now],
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
        undo: () => back(post),
      }),
    [act, actions, back, room],
  );

  const takeOff = useCallback(
    (post: PostDoc) =>
      act(() => actions.unschedule(post.id), {
        done: `“${titleOf(post)}” has no slot now.`,
        undo: () => back(post),
      }),
    [act, actions, back],
  );
  return { moveTo, takeOff, isBusy };
}
