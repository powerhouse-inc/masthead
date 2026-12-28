/** A free slot with a one-click fix: an approved post, an idea, or a new post. */
import { newRequest } from "../../lib/asking.js";
import { undoneFor } from "../../lib/said.js";
import { useState } from "react";
import { can } from "../../../../lib/roles.js";
import type { Gap } from "../../lib/gaps.js";
import type { DestinationChoice, SlotChoice } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import { capital } from "../../lib/time.js";
import { titleOf } from "../../lib/standing.js";
import {
  useAct,
  useMinute,
  useReady,
  useRoom,
} from "../../lib/use-newsroom.js";
import { usePlan } from "../../lib/use-plan.js";
import { Button, LinkButton } from "../../ui/index.js";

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
  const { actions, hasAi } = useReady();
  const { publication, times } = useRoom();
  const now = useMinute();
  const [ideas, setIdeas] = useState<readonly string[] | null>(null);
  const search = useAct();
  const create = useAct();

  async function find() {
    const answer = await search.act(() =>
      actions.findIdeas({ slot: choice }, { request: newRequest() }),
    );
    if (answer.ok) setIdeas(answer.value.ideas.map(({ title }) => title));
  }
  function use(title: string) {
    const preset = publication.presets.find(({ id }) => id === slot.presetId);
    const destinations: DestinationChoice[] = preset?.destinations ?? [];
    void create.act(
      () =>
        actions.createPost({
          title,
          status: "IDEA",
          destinations,
          slot: mayPlan ? choice : undefined,
        }),
      {
        done: ({ withoutSlot }) =>
          withoutSlot
            ? `“${title}” is an idea now, but without a slot: somebody took this one meanwhile.`
            : mayPlan
              ? `“${title}” is an idea for ${times.when(at, now)}.`
              : `“${title}” is an idea now. An editor gives it a slot.`,
        // Only editors may put a post away again.
        undo: mayPlan
          ? ({ postId, madeOn }) =>
              // Not once somebody has gone on with it.
              actions.archive(postId, {
                status: "IDEA",
                contentRevision: madeOn,
                seenReviews: 0,
              })
          : undefined,
        undone: () => undoneFor(`“${title}”`),
      },
    );
    setIdeas((left) => left?.filter((idea) => idea !== title) ?? null);
  }

  if (search.isBusy) {
    return (
      <div role="status">
        <p className="text-mh-ink-soft">
          Looking at your style guide and recent titles
        </p>
        <div className="mh-writing" aria-hidden="true">
          <i style={{ width: "80%" }} />
          <i style={{ width: "60%" }} />
        </div>
      </div>
    );
  }
  if (ideas !== null) {
    return (
      <div className="grid w-full justify-items-start gap-1.5">
        {ideas.length === 0 && (
          <p className="text-mh-ink-soft">
            Nothing new this time. Ask again, or start with an empty page.
          </p>
        )}
        <ul className="w-full">
          {ideas.map((title) => (
            <li
              key={title}
              className="flex items-center justify-between gap-3 border-mh-rule py-1.75 text-mh-pencil not-first:border-t"
            >
              <span className="mh-hl text-mh-h-sm">{title}</span>
              <Button
                look="blue"
                busy={create.isBusy}
                aria-label={`Use “${title}”`}
                onClick={() => use(title)}
              >
                Use it
              </Button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          className="mh-link text-mh-sm"
          onClick={() => setIdeas(null)}
        >
          {ideas.length > 0 ? "Discard these ideas" : "Close"}
        </button>
      </div>
    );
  }
  const href = hrefOf("new", choice.at.toISOString(), slot.id);
  return (
    <div className="flex flex-wrap gap-2">
      {hasAi && <Button onClick={() => void find()}>Find ideas for it</Button>}
      <LinkButton look={hasAi ? "quiet" : "line"} href={href}>
        New post
      </LinkButton>
    </div>
  );
}
