/** What a person has to do about a post that isn't out yet. */
import { approvalState } from "../../../../document-models/post/approval.js";
import { can } from "../../../../lib/roles.js";
import { freeSlots } from "../../lib/gaps.js";
import { missedBecause } from "../../lib/happened.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import type { Room } from "../../lib/room.js";
import { titleOf } from "../../lib/standing.js";
import { capital, joined } from "../../lib/time.js";
import {
  useAct,
  useMinute,
  useReady,
  useRoom,
} from "../../lib/use-newsroom.js";
import { usePlan } from "../../lib/use-plan.js";
import { Button, LinkButton } from "../../ui/index.js";
import { MoveMenu } from "./MoveMenu.js";
import { ReviewHere } from "./ReviewHere.js";
import { Do, Quote, Why } from "./Row.js";

/** Why it is this person's turn. */
function askedFor({ state }: PostDoc, room: Room): string {
  const { missing, changesRequestedBy } = approvalState(state, room.rules);
  if (changesRequestedBy.includes(room.me.id)) {
    return "You asked for a change, and now it is back with you.";
  }
  if (state.returnReason) {
    return `It was approved before, but it came back: ${state.returnReason}`;
  }
  if (missing === 0) {
    return "All of it was approved before and hasn’t changed. Somebody has to confirm it.";
  }
  const writers = state.contributors
    .filter(({ id }) => id !== room.me.id)
    .map(({ id }) => room.shortName(id));
  return `${capital(joined(writers))} ${writers.length > 1 ? "ask" : "asks"} you to read it.`;
}

export function Review({ post, at }: { post: PostDoc; at: number | null }) {
  const room = useRoom();
  const now = useMinute();
  return (
    <>
      <Why>
        {askedFor(post, room)}{" "}
        {at === null
          ? "It goes out once it has a slot."
          : at <= now
            ? "Its slot has just passed, so it needs a new one, too."
            : `It goes out ${room.times.whenAt(at, now)} if it is approved by then.`}
      </Why>
      <ReviewHere post={post} />
    </>
  );
}

/** Approved once, and not by the rules of today. */
export function Reapprove({ post }: { post: PostDoc }) {
  const { actions } = useReady();
  const { act, isBusy } = useAct();
  return (
    <>
      <Why>
        The review rules have become stricter since it was approved, so it stays
        here until it is approved again.
      </Why>
      <Do>
        <Button
          look="solid"
          busy={isBusy}
          busyLabel="Sending"
          onClick={() =>
            void act(() => actions.resubmit(post.id), {
              done: `“${titleOf(post)}” is in review again.`,
            })
          }
        >
          Send it to review again
        </Button>
        <LinkButton href={hrefOf("post", post.id)}>Open the post</LinkButton>
      </Do>
    </>
  );
}

export function Changes({ post }: { post: PostDoc }) {
  const room = useRoom();
  const request = post.state.reviews.findLast(
    ({ verdict }) => verdict === "REQUEST_CHANGES",
  );
  return (
    <>
      <Why>
        {request
          ? `${capital(room.shortName(request.reviewer.id))} asked for a change:`
          : "Somebody asked for a change."}
      </Why>
      {request?.comment && <Quote>{request.comment}</Quote>}
      <Do>
        <LinkButton look="solid" href={hrefOf("post", post.id)}>
          Make the change
        </LinkButton>
      </Do>
    </>
  );
}

export function Missed({ post }: { post: PostDoc }) {
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const { moveTo, isBusy } = usePlan();
  const next = freeSlots(posts, room, now, 1).at(0);
  const mayMove = can(room.me.role, "schedule", false);
  return (
    <>
      <Why>
        {missedBecause(post.state)}{" "}
        {!mayMove
          ? "An editor can give it another slot."
          : next && `The next free slot is ${room.times.whenAt(next.at, now)}.`}
      </Why>
      {mayMove && (
        <Do>
          {next && (
            <Button
              look="solid"
              busy={isBusy}
              onClick={() =>
                void moveTo(post, {
                  at: new Date(next.at),
                  slotId: next.slot.id,
                })
              }
            >
              Move to {room.times.shortDay(next.at)},{" "}
              {room.times.clock(next.at)}
            </Button>
          )}
          <MoveMenu post={post} label="Choose another slot" />
        </Do>
      )}
    </>
  );
}
