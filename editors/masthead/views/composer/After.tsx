/** Once it is on its way: where it is by now, and what needs a person. */
import { useEffect, useState } from "react";
import { can } from "../../../../lib/roles.js";
import type { Delivery, PostDoc } from "../../lib/newsroom.js";
import { liveLink, shortAddress } from "../../lib/page-address.js";
import { placeWord } from "../../lib/place-words.js";
import { inSentence, placesOf, whyStuck } from "../../lib/places.js";
import type { Room } from "../../lib/room.js";
import { strandedPlaces, upcoming } from "../../lib/runsheet.js";
import { capital, curly } from "../../lib/time.js";
import { useKnown } from "../../lib/use-known.js";
import { isOnBlog } from "../../lib/standing.js";
import { useMinute, useReady, useRoom } from "../../lib/use-newsroom.js";
import { removalSays } from "../../lib/website.js";
import { awaitsPlace, noWay, waitsFor } from "../../lib/waiting.js";
import { Button, ChannelMark, useSure } from "../../ui/index.js";
import {
  Failed,
  LeaveOut,
  NoLink,
  Unclear,
  WhenKnown,
} from "../desk/DeliveryRows.js";
import { HandOff } from "../desk/HandOff.js";
import { ReviewHere } from "../desk/ReviewHere.js";
import type { Draft } from "./draft.js";
import type { Goal } from "./goal.js";
import { Ledger } from "./Ledger.js";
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
        : `Out since ${times.when(Date.parse(at), now)}`;
    case "SENDING":
      return "Going out now";
    case "SKIPPED":
      return "Left out";
    case "UNCLEAR":
    case "FAILED":
    case "NEEDS_ACTION":
    case "NEEDS_APPROVAL":
      return placeWord(delivery, room);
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
  const sure = useSure();
  /** Just now, by this person, who has to know whether a website heard of it. */
  const [isTaken, setTaken] = useState(false);
  const { state } = post;
  const mayHandle = can(room.me.role, "handleDelivery", false);
  const stranded = strandedPlaces(state, room, now);
  const isMainBlog = state.destinations.some(
    (one) => one.channelId === "blog" && one.role === "MAIN",
  );
  async function takeOff() {
    const teasers = isMainBlog
      ? " Teasers that still wait don’t go out. What other places have stays there, with that link."
      : "";
    const isWanted = await sure({
      title: "Take it off the blog?",
      says: [
        `Its page is gone then, and its link leads nowhere.${teasers} It can’t be put back.`,
      ],
      yes: "Take it off the blog",
    });
    if (isWanted && (await steps.takeOffBlog()).ok) setTaken(true);
  }
  return (
    <div>
      <h2 className="font-semibold">Where it is now</h2>
      <ul className="mh-deliveries">
        {placesOf(state).flatMap(({ channelId }) => {
          const delivery = state.deliveries.find(
            (one) => one.channelId === channelId,
          );
          if (!delivery) return [];
          const { status } = delivery;
          const link = liveLink(state, delivery);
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
                {link && (
                  <a
                    className="mh-link text-mh-sm"
                    href={link}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {shortAddress(link)}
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
                      {delivery.error && curly(delivery.error)} An editor sees
                      to it.
                    </p>
                  )
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {mayHandle && stranded.length > 0 && <NoLink post={post} />}
      <div role="status">{isTaken && <WebsiteHeard />}</div>
      {isOnBlog(state) && can(room.me.role, "takeOffBlog", false) && (
        <div className="mt-2 -ml-2.5">
          <Button
            decides
            look="quiet"
            busy={steps.isBusy}
            onClick={() => void takeOff()}
          >
            Take it off the blog
          </Button>
        </div>
      )}
    </div>
  );
}

const LOOK_EVERY = 4000;
const LOOKS = 8;

/** Whether one's own website has heard that an article is gone. */
function WebsiteHeard() {
  const { actions } = useReady();
  const [says, setSays] = useState<string | null>(null);
  useEffect(() => {
    let isWanted = true;
    void (async () => {
      for (let look = 0; look < LOOKS && isWanted; look++) {
        const answer = await actions.site();
        if (!isWanted) return;
        if (answer.ok) {
          const { address, lastCall } = answer.value;
          setSays(removalSays({ address, lastCall }));
          if (address === null) return;
          if (lastCall?.event === "article.removed" && lastCall.ok) return;
        }
        await new Promise((go) => setTimeout(go, LOOK_EVERY));
      }
    })();
    return () => {
      isWanted = false;
    };
  }, [actions]);
  return says && <p className="mt-2 text-mh-sm wrap-anywhere">{says}</p>;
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
    case "SENDING":
      return <OnItsWay post={post} channelId={channelId} isHeld={isHeld} />;
    default:
      return room.channel(channelId) ? null : (
        <p className="text-mh-sm">Its channel is gone.</p>
      );
  }
}

/**
 * It goes on by itself. Whoever doesn't want that can leave it out for as long as
 * the server says that this is possible.
 */
function OnItsWay({
  post,
  channelId,
  isHeld,
}: {
  post: PostDoc;
  channelId: string;
  isHeld: boolean;
}) {
  const { placeOf, why } = useKnown(post);
  const known = placeOf(channelId);
  const delivery = post.state.deliveries.find(
    (one) => one.channelId === channelId,
  );
  // What waits can nearly always be left out, and what is being sent hardly ever.
  if (!(known?.canSkip ?? delivery?.status !== "SENDING")) return null;
  return (
    <WhenKnown known={known} why={why}>
      {/* Why it is late, or what the last try has said. */}
      {delivery?.error && <p className="text-mh-sm">{curly(delivery.error)}</p>}
      <div className={isHeld ? "mt-2" : "mt-1 -ml-2.5"}>
        <LeaveOut
          post={post}
          channelId={channelId}
          look={isHeld ? "line" : "quiet"}
        />
      </div>
    </WhenKnown>
  );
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
