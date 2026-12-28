/** What a free slot offers. */
import { can } from "../../../../lib/roles.js";
import type { Slot } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import { capital } from "../../lib/time.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { SlotIdeas } from "../composer/ai/SlotIdeas.js";

/** For authors: they write for a slot, and don't choose it. */
export const EDITORS_GIVE = "An editor gives it the slot.";

/** New post takes the slot and its preset from the address. */
export function FillSlot({ at, slot }: { at: number; slot: Slot }) {
  const { times, me } = useRoom();
  const now = useMinute();
  const mayPlan = can(me.role, "schedule", false);
  return (
    <>
      <SlotIdeas
        key={`${at} ${slot.id}`}
        slot={{ at: new Date(at), slotId: slot.id }}
        presetId={slot.presetId}
        mayPlan={mayPlan}
        aside={`Ideas for ${capital(times.when(at, now))}`}
      >
        <a
          className="mh-link"
          href={hrefOf("new", new Date(at).toISOString(), slot.id)}
          aria-label={`New post for ${capital(times.when(at, now))}`}
        >
          New post
        </a>
      </SlotIdeas>
      {!mayPlan && <small>{EDITORS_GIVE}</small>}
    </>
  );
}
