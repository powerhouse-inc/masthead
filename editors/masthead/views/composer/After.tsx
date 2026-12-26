/** Once it is on its way: where it is by now, and what needs a person. */
import { useState } from "react";
import { can } from "../../../../lib/roles.js";
import type { Delivery, PostDoc } from "../../lib/newsroom.js";
import { shortAddress } from "../../lib/page-address.js";
import { inSentence, placesOf, whyStuck } from "../../lib/places.js";
import type { Room } from "../../lib/room.js";
import { strandedPlaces, upcoming } from "../../lib/runsheet.js";
import { capital } from "../../lib/time.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { awaitsPlace, noWay, waitsFor } from "../../lib/waiting.js";
import { Button, ChannelMark } from "../../ui/index.js";
import { Failed, LeaveOut, NoLink, Unclear } from "../desk/DeliveryRows.js";
import { HandOff } from "../desk/HandOff.js";
import { ReviewHere } from "../desk/ReviewHere.js";
import type { Draft } from "./draft.js";
import type { Goal } from "./goal.js";
import { Ledger } from "./Ledger.js";
import { Sure, type Question } from "./Sure.js";
import { useSteps } from "./use-steps.js";

const TROUBLE = new Set<Delivery["status"]>([
  "UNCLEAR",
  "FAILED",
  "NEEDS_ACTION",
  "NEEDS_APPROVAL",
]);

/** Where one place stands, in a few words. */
export function deliverySays(
  post: PostDoc,
  delivery: Delivery,
  room: Room,
  now: number,
): string {
  const { channelId, status, at } = delivery;
  const { times } = room;
  const { state } = post;
  switch (status) {
    case "SENT":
      return channelId === "blog" && state.offBlogAt
        ? `Taken off ${times.whenAt(Date.parse(state.offBlogAt), now)}`
        : `Posted ${times.whenAt(Date.parse(at), now)}`;
    case "SENDING":
      return "Going out now";
    case "SKIPPED":
      return "Left out";
    case "UNCLEAR":
      return "Nobody knows if it was posted";
    case "FAILED":
      return "Not posted";
    case "NEEDS_ACTION":
      return "Waits for a person";
    case "NEEDS_APPROVAL":
      return "Its new text needs an approval";
    case "WAITING":
    case "QUEUED": {
      const stuck = whyStuck(state, channelId, room);
      if (stuck) return stuck;
      const next = upcoming(post, room).find(
        (one) => one.channelId === channelId,
      );
      if (!next) return "It can’t go out any more: there is no link to it";
      if (next.at === null) return "Waits for the link";
      return next.at <= now
        ? "Goes out any moment"
        : `Goes out ${times.whenAt(next.at, now)}`;
    }
  }
}

export function After({
  draft,
  post,
  onGo,
}: {
  draft: Draft;
  post: PostDoc;
  onGo: (goal: Goal) => void;
}) {
  const room = useRoom();
  const now = useMinute();
  const steps = useSteps(draft);
  const [question, setQuestion] = useState<Question | null>(null);
  const { state } = post;
  const mayHandle = can(room.me.role, "handleDelivery", false);
  const stranded = strandedPlaces(state, room, now);
  const isOnBlog =
    state.offBlogAt === null &&
    state.deliveries.some(
      (one) => one.channelId === "blog" && one.status === "SENT",
    );
  const isMainBlog = state.destinations.some(
    (one) => one.channelId === "blog" && one.role === "MAIN",
  );
  return (
    <div>
      <h2 className="font-semibold">Where it is now</h2>
      <ul className="mh-deliveries">
        {placesOf(state).flatMap(({ channelId }) => {
          const delivery = state.deliveries.find(
            (one) => one.channelId === channelId,
          );
          if (!delivery) return [];
          const { status, url } = delivery;
          const isRed = TROUBLE.has(status) || stranded.includes(channelId);
          const isPending = status === "WAITING" || status === "QUEUED";
          const isHeld = isPending && whyStuck(state, channelId, room) !== null;
          return (
            <li key={channelId}>
              <ChannelMark
                moduleId={room.channel(channelId)?.moduleId ?? "gone"}
                state={
                  isRed || isHeld ? "trouble" : status === "SENT" ? "on" : "off"
                }
              />
              <div className="min-w-0 wrap-anywhere">
                <b className="font-semibold">{room.channelName(channelId)}</b>
                <p
                  className={`text-mh-sm ${isRed || isHeld ? "font-semibold text-mh-red" : "text-mh-ink-soft"}`}
                >
                  {deliverySays(post, delivery, room, now)}
                </p>
                {/* Off the blog, its page is gone. The others stay there, and
                    somebody may want to delete them now. */}
                {url && (channelId !== "blog" || state.offBlogAt === null) && (
                  <a
                    className="mh-link text-mh-sm"
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {shortAddress(url)}
                  </a>
                )}
                {mayHandle ? (
                  <ToDo
                    post={post}
                    delivery={delivery}
                    isHeld={isHeld}
                    onGo={onGo}
                  />
                ) : (
                  isRed && (
                    <p className="text-mh-sm text-mh-ink-soft">
                      {delivery.error} An editor sees to it.
                    </p>
                  )
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {mayHandle && stranded.length > 0 && <NoLink post={post} />}
      {isOnBlog && can(room.me.role, "takeOffBlog", false) && (
        <div className="mt-2 -ml-2.5">
          <Button
            look="quiet"
            busy={steps.isBusy}
            onClick={() =>
              setQuestion({
                title: "Take it off the blog?",
                says: (
                  <p>
                    Its page is gone then, and its link leads nowhere.
                    {isMainBlog &&
                      " Teasers that still wait don’t go out. What other places have stays there, with that link."}{" "}
                    It can’t be put back.
                  </p>
                ),
                yes: "Take it off the blog",
                act: () => void steps.takeOffBlog(),
              })
            }
          >
            Take it off the blog
          </Button>
        </div>
      )}
      {question && (
        <Sure question={question} onClose={() => setQuestion(null)} />
      )}
    </div>
  );
}

/** What an editor can do about one place. The Desk has the same parts. */
function ToDo({
  post,
  delivery: { channelId, status },
  isHeld,
  onGo,
}: {
  post: PostDoc;
  delivery: Delivery;
  isHeld: boolean;
  onGo: (goal: Goal) => void;
}) {
  const room = useRoom();
  switch (status) {
    case "UNCLEAR":
      return <Unclear post={post} channelId={channelId} />;
    case "FAILED":
      return (
        <Failed
          post={post}
          channelId={channelId}
          onChange={() => onGo(channelId)}
        />
      );
    case "NEEDS_ACTION":
      return <HandOff post={post} channelId={channelId} hasSteps />;
    case "NEEDS_APPROVAL":
      return <ChangedPlace post={post} channelId={channelId} />;
    case "WAITING":
    case "QUEUED":
      return isHeld ? (
        <div className="mt-2">
          <LeaveOut post={post} channelId={channelId} />
        </div>
      ) : null;
    default:
      return room.channel(channelId) ? null : (
        <p className="text-mh-sm">Its channel is gone.</p>
      );
  }
}

/** A text that was changed after a channel had refused it. */
function ChangedPlace({
  post,
  channelId,
}: {
  post: PostDoc;
  channelId: string;
}) {
  const room = useRoom();
  const { state } = post;
  const isMine = awaitsPlace(state, channelId, room.me.id, room.rules);
  const who = waitsFor(state, room, channelId);
  return (
    <>
      <Ledger
        state={state}
        channelId={channelId}
        whose={null}
        onWhose={() => undefined}
      />
      {isMine ? (
        <ReviewHere post={post} channelId={channelId} isOpen />
      ) : (
        <p className="mt-2 text-mh-sm">
          {who === null
            ? noWay(state, room, channelId)
            : `${capital(who)} can approve it. Then it goes to ${inSentence(channelId, room)}, and nowhere else.`}
        </p>
      )}
    </>
  );
}
