/** Slots that change together with their posts, in memory: in one step. */
import type { Action } from "document-model";
import { replanned, type Fate } from "../../../lib/replan.js";
import { fail } from "./memory-actions.js";
import type { Memory } from "./memory-newsroom.js";
import type { SeenPost } from "./newsroom.js";
import { scheduled } from "./memory-plan.js";
import { clockOf, plannedIn, seenIn } from "./slot-moves.js";
import { titleOf } from "./standing.js";

/**
 * Makes the change and all moves, if every post is still as the person saw it.
 * The caller has checked the role and what was typed.
 */
export function replan(
  memory: Memory,
  step: Action,
  seen: readonly SeenPost[],
): void {
  const now = memory.now();
  const next = memory.tried(step);
  const { posts, taken } = plannedIn(
    memory.posts(),
    { rules: memory.rules() },
    now,
  );
  const fates = replanned(
    posts,
    clockOf(memory.publication().state),
    clockOf(next),
    now,
    taken,
  );
  assertSeen(memory, seen, fates);
  const at = memory.iso();
  const by = { id: memory.me().id };
  memory.commit(
    [step],
    fates.flatMap(({ id, to }) => {
      if (to === null) return [];
      const slotId = posts.find((post) => post.id === id)?.slotId ?? undefined;
      const slot = { at: new Date(to), slotId };
      return [{ postId: id, step: scheduled(slot, by, at) }];
    }),
  );
}

function assertSeen(
  memory: Memory,
  seen: readonly SeenPost[],
  fates: readonly Fate[],
) {
  const end = "Nothing was changed. Look at the list again.";
  const named = (id: string) => `“${titleOf(memory.post(id))}”`;
  const real = seenIn(fates);
  for (const { postId, at, to } of seen) {
    const now = real.find((one) => one.postId === postId);
    const { schedule } = memory.post(postId).state;
    if (!now || now.at.getTime() !== at.getTime()) {
      const why = !schedule
        ? "has no time any more"
        : Date.parse(schedule.slotAt) === at.getTime()
          ? "isn’t planned like this any more"
          : "has another time since you looked";
      throw fail("REFUSED", `${named(postId)} ${why}. ${end}`);
    }
    if (now.to?.getTime() !== to?.getTime()) {
      const why = "would end up at another time than you saw";
      throw fail("REFUSED", `${named(postId)} ${why}. ${end}`);
    }
  }
  const other = real.find(
    ({ postId }) => !seen.some((one) => one.postId === postId),
  );
  if (other) {
    const why = "is in one of these slots now";
    throw fail("REFUSED", `${named(other.postId)} ${why}. ${end}`);
  }
}
