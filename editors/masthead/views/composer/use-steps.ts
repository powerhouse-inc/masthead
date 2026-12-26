/** The steps of a post, each saved first and said afterwards. */
import { movedSays } from "../../lib/board-after.js";
import type { BoardMove } from "../../lib/board-moves.js";
import type { Answer, PostDoc, Ready } from "../../lib/newsroom.js";
import { stepSeen } from "../../lib/revision.js";
import { approvedSays, plannedSays } from "../../lib/said.js";
import { quoted } from "../../lib/standing.js";
import { useAct, useReady, useRoom } from "../../lib/use-newsroom.js";
import type { Draft } from "./draft.js";

export type Steps = ReturnType<typeof useSteps>;

export function useSteps(draft: Draft) {
  const { actions } = useReady();
  const room = useRoom();
  const { post } = draft.view();
  const { act, isBusy } = useAct(post);
  const { postId } = draft;
  const latest = (posts: readonly PostDoc[]) =>
    posts.find(({ id }) => id === postId) ?? draft.view().post;
  /** The same words as after a move on the Board. */
  const says =
    (kind: BoardMove["kind"]) =>
    (_: unknown, { posts }: Ready, now: number) =>
      movedSays({ kind } as BoardMove, latest(posts), room, now);

  const { state } = post;
  const { status, schedule } = state;
  /** So that nobody takes back an approval that isn't on their screen. */
  const seen = stepSeen(state);
  const wasApproved = status === "APPROVED";
  /** Whether restoring it brings all of it back. */
  const losesNothing =
    status === "PUBLISHED" || (status === "DRAFT" && !schedule);

  return {
    isBusy,
    losesNothing,
    submit: () =>
      act(() => draft.step(() => actions.submit(postId)), {
        done: says("submit"),
      }),
    withdraw: () =>
      act(() => draft.step(() => actions.withdraw(postId, seen)), {
        done: says("withdraw"),
        // Its approval doesn't come back with it.
        undo: wasApproved ? undefined : () => actions.submit(postId),
      }),
    resubmit: () =>
      act(() => draft.step(() => actions.resubmit(postId, seen)), {
        done: says("resubmit"),
      }),
    approve: () =>
      act(() => draft.judge((read) => actions.approve(read)), {
        done: (verdict, { posts }, now) =>
          approvedSays(verdict, latest(posts), room, now),
      }),
    askForChanges: (words: string): Promise<Answer> =>
      draft.sendBack((read) => actions.requestChanges(read, words)),
    publishNow: () =>
      act(() => draft.step(() => actions.publishNow(postId)), {
        done: (_, { posts }, now) => plannedSays(latest(posts), room, now),
      }),
    archive: () =>
      act(() => draft.step(() => actions.archive(postId, seen)), {
        done: says("archive"),
        undo: losesNothing ? () => actions.restore(postId) : undefined,
      }),
    restore: () =>
      act(() => actions.restore(postId), { done: says("restore") }),
    takeOffBlog: () =>
      act(() => actions.takeOffBlog(postId), {
        done: `${quoted(post)} is off the blog now.`,
      }),
  };
}
