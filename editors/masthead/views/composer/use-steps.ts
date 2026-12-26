/** The steps of a post, each saved first and said afterwards. */
import type { Answer, PostDoc } from "../../lib/newsroom.js";
import { approvedSays, plannedSays } from "../../lib/said.js";
import { useAct, useReady, useRoom } from "../../lib/use-newsroom.js";
import type { Draft } from "./draft.js";

export type Steps = ReturnType<typeof useSteps>;

export function useSteps(draft: Draft) {
  const { actions } = useReady();
  const room = useRoom();
  const { act, isBusy } = useAct();
  const { postId } = draft;
  const latest = (posts: readonly PostDoc[]) =>
    posts.find(({ id }) => id === postId) ?? draft.view().post;

  const wasApproved = draft.view().post.state.status === "APPROVED";

  return {
    isBusy,
    submit: () =>
      act(() => draft.step(() => actions.submit(postId)), {
        done: "It is in review now.",
      }),
    withdraw: () =>
      act(() => draft.step(() => actions.withdraw(postId)), {
        done: "Back in draft.",
        // Its approval doesn't come back with it.
        undo: wasApproved ? undefined : () => actions.submit(postId),
      }),
    resubmit: () =>
      act(() => draft.step(() => actions.resubmit(postId)), {
        done: "It is in review again.",
      }),
    approve: () =>
      act(() => draft.judge((read) => actions.approve(read)), {
        done: (verdict, { posts }, now) =>
          approvedSays(verdict, latest(posts), room, now),
      }),
    askForChanges: (words: string): Promise<Answer> =>
      draft.judge((read) => actions.requestChanges(read, words)),
    publishNow: () =>
      act(() => draft.step(() => actions.publishNow(postId)), {
        done: (_, { posts }, now) => plannedSays(latest(posts), room, now),
      }),
    archive: () =>
      act(() => draft.step(() => actions.archive(postId)), {
        done: "Archived.",
        undo: () => actions.restore(postId),
      }),
    restore: () => act(() => actions.restore(postId), { done: "It is back." }),
    takeOffBlog: () =>
      act(() => actions.takeOffBlog(postId), {
        done: "It is off the blog now.",
      }),
  };
}
