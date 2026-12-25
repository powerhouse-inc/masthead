/** What a person has to do about a post that isn't out yet. */
import { can } from "../../../../lib/roles.js";
import { freeSlots } from "../../lib/needs.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import { capital } from "../../lib/time.js";
import { useMinute, useReady, useRoom } from "../../lib/use-newsroom.js";
import { usePlan } from "../../lib/use-plan.js";
import { Button, LinkButton } from "../../ui/index.js";
import { MoveMenu } from "./MoveMenu.js";
import { ReviewHere } from "./ReviewHere.js";
import { Do, Why } from "./Row.js";

export function Review({ post, at }: { post: PostDoc; at: number | null }) {
  const room = useRoom();
  const now = useMinute();
  const { contributors, returnReason } = post.state;
  const writers = contributors
    .filter(({ id }) => id !== room.me.id)
    .map(({ id }) => room.shortName(id));
  return (
    <>
      <Why>
        {returnReason
          ? `It was approved before, but it came back: ${returnReason} `
          : `${new Intl.ListFormat("en-GB").format(writers)} ${writers.length > 1 ? "ask" : "asks"} you to read it. `}
        {at === null
          ? "It goes out once it has a slot."
          : `It goes out ${room.times.whenAt(at, now)} if it is approved by then.`}
      </Why>
      <ReviewHere post={post} />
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
      {request?.comment && (
        <blockquote className="mt-2 max-w-[62ch] border-l-4 border-mh-red py-0.5 pl-3 whitespace-pre-line">
          {request.comment}
        </blockquote>
      )}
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
  const { status, missedReason } = post.state;
  const reason =
    missedReason === "TOO_LATE"
      ? "The server wasn’t running at that time, so it did not go out."
      : status === "APPROVED"
        ? "It was approved after its slot, so it did not go out."
        : "Nobody approved it in time, so it did not go out.";
  const mayMove = can(room.me.role, "schedule", false);
  return (
    <>
      <Why>
        {reason}{" "}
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
