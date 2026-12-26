/**
 * Slots are about to fall at other times. Their posts stay where they are, or
 * come along, and the person decides which before anything is saved.
 */
import { useCallback, useId, useMemo, type ReactNode } from "react";
import type { After } from "../../lib/after.js";
import { movesAlong, offSlot, type Move } from "../../lib/consequences.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { titleOf } from "../../lib/standing.js";
import { joined } from "../../lib/time.js";
import {
  useMinute,
  useReady,
  useRoom,
  wordsOf,
} from "../../lib/use-newsroom.js";
import { Affected, postCount } from "../Affected.js";

export type Choice = "stay" | "along";

export function useSlotMoves(end: After | null) {
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  return useMemo(() => {
    const lines = end?.ok ? offSlot(posts, room, end.room, now) : [];
    const { moves, tooLate } = end?.ok
      ? movesAlong(lines, room, end.room, now)
      : { moves: [], tooLate: [] };
    return { lines, moves, tooLate };
  }, [end, posts, room, now]);
}

const quoted = (posts: readonly PostDoc[]) =>
  joined(posts.map((post) => `“${titleOf(post)}”`));

/** Makes the moves one after another. Ends in what to say about them. */
export function useMoveAll() {
  const { posts, actions } = useReady();
  return useCallback(
    async (moves: readonly Move[]): Promise<string> => {
      const failed: { post: PostDoc | undefined; why: string }[] = [];
      for (const { postId, slot } of moves) {
        const answer = await actions.schedule(postId, slot);
        if (answer.ok) continue;
        const post = posts.find(({ id }) => id === postId);
        failed.push({ post, why: wordsOf(answer.error) });
      }
      const count = moves.length - failed.length;
      const moved = count > 0 ? ` ${postCount(count)} moved along.` : "";
      if (failed.length === 0) return moved;
      const names = quoted(failed.flatMap(({ post }) => post ?? []));
      return `${moved} ${names} stayed: ${failed[0].why}`;
    },
    [posts, actions],
  );
}

export function SlotMoves({
  found: { lines, moves, tooLate },
  choice,
  onChoose,
}: {
  found: ReturnType<typeof useSlotMoves>;
  choice: Choice;
  onChoose: (choice: Choice) => void;
}) {
  const name = useId();
  if (lines.length === 0) return null;
  const count = postCount(lines.length);
  return (
    <div className="grid gap-3">
      <p className="font-semibold">
        {count} {lines.length === 1 ? "sits" : "sit"} in these slots now.
      </p>
      <Affected lines={lines} />
      {moves.length > 0 && (
        <fieldset className="grid gap-2">
          <legend className="mh-label">What happens to them?</legend>
          <Radio
            name={name}
            isOn={choice === "stay"}
            onChoose={() => onChoose("stay")}
          >
            They stay where they are, and the slots are free for others
          </Radio>
          <Radio
            name={name}
            isOn={choice === "along"}
            onChoose={() => onChoose("along")}
          >
            {moves.length === lines.length
              ? "They move along with their slots"
              : `${postCount(moves.length)} ${moves.length === 1 ? "moves" : "move"} along, the rest stay`}
          </Radio>
        </fieldset>
      )}
      {choice === "along" && tooLate.length > 0 && (
        <p>
          {quoted(tooLate.map(({ post }) => post))}{" "}
          {tooLate.length === 1 ? "stays" : "stay"} in any case: the new time is
          over already.
        </p>
      )}
    </div>
  );
}

function Radio({
  name,
  isOn,
  onChoose,
  children,
}: {
  name: string;
  isOn: boolean;
  onChoose: () => void;
  children: ReactNode;
}) {
  return (
    <label className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-2.5">
      <input
        type="radio"
        className="mh-check"
        name={name}
        checked={isOn}
        onChange={onChoose}
      />
      <span>{children}</span>
    </label>
  );
}
