/** What a free slot offers. */
import { can } from "../../../../lib/roles.js";
import type { Slot } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import { capital } from "../../lib/time.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";

/** For authors: they write for a slot, and don't choose it. */
export const EDITORS_GIVE = "An editor gives it the slot.";

/**
 * New post takes the slot and its preset from the address.
 *
 * "Fill with ideas" (Task 18c) goes in here, beside "New post": `at` and `slot`
 * are all that `actions.findIdeas` and `actions.createPost` need.
 */
export function FillSlot({ at, slot }: { at: number; slot: Slot }) {
  const { times, me } = useRoom();
  const now = useMinute();
  return (
    <>
      <a
        className="mh-link"
        href={hrefOf("new", new Date(at).toISOString(), slot.id)}
        aria-label={`New post for ${capital(times.when(at, now))}`}
      >
        New post
      </a>
      {!can(me.role, "schedule", false) && <small>{EDITORS_GIVE}</small>}
    </>
  );
}
