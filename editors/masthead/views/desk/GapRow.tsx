/** A free slot with a one-click fix: an approved post, an idea, or a new post. */
import { can } from "../../../../lib/roles.js";
import type { Gap } from "../../lib/gaps.js";
import type { SlotChoice } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import { capital } from "../../lib/time.js";
import { titleOf } from "../../lib/standing.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { usePlan } from "../../lib/use-plan.js";
import { Button, LinkButton } from "../../ui/index.js";
import { SlotIdeas } from "../composer/ai/SlotIdeas.js";

export function GapRow({ gap }: { gap: Gap }) {
  const { times, me } = useRoom();
  const { at, slot, fits } = gap;
  const choice: SlotChoice = { at: new Date(at), slotId: slot.id };
  const mayPlan = can(me.role, "schedule", false);
  return (
    <li
      data-at={at}
      className="grid grid-cols-[96px_minmax(0,1fr)] items-start gap-x-4 border-t-[1.5px] border-mh-rule py-3 mh-narrow:grid-cols-[82px_minmax(0,1fr)]! mh-phone:grid-cols-1! mh-phone:gap-y-1.5!"
    >
      <p className="pt-2.25 font-mh-head text-mh-h-sm leading-[1.1] mh-phone:pt-0!">
        {capital(times.shortDay(at))}, {times.clock(at)}
        <small className="block font-mh-text text-mh-xs leading-[1.3] text-mh-ink-soft mh-phone:ml-1.5! mh-phone:inline!">
          {slot.label}
        </small>
      </p>
      {fits && mayPlan ? (
        <PutIn post={fits} slot={choice} />
      ) : (
        <Invent gap={gap} slot={choice} mayPlan={mayPlan} />
      )}
    </li>
  );
}

function PutIn({
  post,
  slot,
}: {
  post: NonNullable<Gap["fits"]>;
  slot: SlotChoice;
}) {
  const { moveTo, isBusy } = usePlan();
  return (
    <div className="grid justify-items-start gap-1.25">
      <Button
        decides
        wrap
        busy={isBusy}
        onClick={() => void moveTo(post, slot)}
      >
        Put in “{titleOf(post)}”
      </Button>
      <p className="text-mh-sm text-mh-ink-soft">Approved, and has no slot.</p>
    </div>
  );
}

function Invent({
  gap: { at, slot },
  slot: choice,
  mayPlan,
}: {
  gap: Gap;
  slot: SlotChoice;
  /** Authors write, and an editor chooses the slot. */
  mayPlan: boolean;
}) {
  return (
    <SlotIdeas slot={choice} presetId={slot.presetId} mayPlan={mayPlan}>
      <LinkButton
        look="line"
        href={hrefOf("new", new Date(at).toISOString(), slot.id)}
      >
        New post
      </LinkButton>
    </SlotIdeas>
  );
}
