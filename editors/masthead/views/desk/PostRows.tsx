/** What a person has to do about a post that isn't out yet. */
import { can } from "../../../../lib/roles.js";
import { freeSlots } from "../../lib/gaps.js";
import { askedFor, missedBecause } from "../../lib/happened.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import { whyRefused } from "../../lib/places.js";
import { titleOf } from "../../lib/standing.js";
import { capital } from "../../lib/time.js";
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

export function Review({ post }: { post: PostDoc }) {
  const room = useRoom();
  const now = useMinute();
  // While it is open here, somebody else may have answered.
  const why = askedFor(post.state, room, now);
  return (
    <>
      {why && <Why>{why}</Why>}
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
            void act(
              () => actions.resubmit(post.id, post.state.reviews.length),
              {
                done: `“${titleOf(post)}” is in review again.`,
              },
            )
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
  /** Another slot alone doesn't help. */
  const isRefused = whyRefused(post.state, room) !== null;
  return (
    <>
      <Why>
        {missedBecause(post.state, room)}{" "}
        {!mayMove
          ? "An editor can give it another slot."
          : next && `The next free slot is ${room.times.whenAt(next.at, now)}.`}
      </Why>
      {mayMove && (
        <Do>
          {isRefused && (
            <LinkButton look="solid" href={hrefOf("post", post.id)}>
              Open the post
            </LinkButton>
          )}
          {next && (
            <Button
              look={isRefused ? "line" : "solid"}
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
