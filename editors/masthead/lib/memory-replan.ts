/** Slots that change together with their posts, in memory: in one step. */
import type { Action } from "document-model";
import { clockOf, otherwise, plannedIn } from "../../../lib/planned.js";
import { replanned } from "../../../lib/replan.js";
import { fail } from "./memory-actions.js";
import type { Memory } from "./memory-newsroom.js";
import type { SeenPost } from "./newsroom.js";
import { scheduled } from "./memory-plan.js";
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
  const { posts, taken } = plannedIn(memory.posts(), memory.rules(), now);
  const fates = replanned(
    posts,
    clockOf(memory.publication().state),
    clockOf(next),
    now,
    taken,
  );
  const other = otherwise(seen, fates, (id) => memory.post(id).state.schedule);
  if (other) {
    const title = titleOf(memory.post(other.postId));
    const end = "Nothing was changed. Look at the list again.";
    throw fail("REFUSED", `“${title}” ${other.why}. ${end}`);
  }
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
