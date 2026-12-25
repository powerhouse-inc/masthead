/** Reading a post on the Desk, and saying yes or no to exactly that text. */
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { fingerprint } from "../../../../document-models/post/fingerprint.js";
import { happenedTo } from "../../lib/happened.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import { slotOf } from "../../lib/standing.js";
import {
  useAct,
  useMinute,
  useReady,
  useRoom,
} from "../../lib/use-newsroom.js";
import { isCalm } from "../../lib/use-place.js";
import { Button, LinkButton } from "../../ui/index.js";
import { PostTexts } from "../PostTexts.js";
import { AskForm } from "./AskForm.js";
import { useOpenRow, useReading } from "./open-rows.js";
import { Do } from "./Row.js";

export function ReviewHere({
  post,
  channelId,
}: {
  post: PostDoc;
  /** Only this place, for a text that was changed on its way. */
  channelId?: string;
}) {
  /** The post as it was opened. A verdict is about this text and no other. */
  const [read, setRead] = useState<PostDoc | null>(null);
  const [isAsking, setAsking] = useState(false);
  const { isGone, hold } = useOpenRow();
  const { wanted, want } = useReading();
  const text = useRef<HTMLDivElement>(null);
  const ask = useRef<HTMLDivElement>(null);
  const room = useRoom();

  /** Shows the text as it is now, and takes the keyboard there. */
  const show = useCallback(() => {
    flushSync(() => setRead(post));
    hold(true);
    text.current?.focus({ preventScroll: true });
  }, [post, hold]);
  function close() {
    setRead(null);
    setAsking(false);
    hold(false);
  }

  // From "Read and approve" in the band.
  useEffect(() => {
    if (wanted !== post.id || channelId !== undefined) return;
    const frame = requestAnimationFrame(() => {
      want(null);
      show();
      text.current?.closest("li")?.scrollIntoView({
        behavior: isCalm() ? "auto" : "smooth",
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [wanted, want, post.id, channelId, show]);

  const open = (
    <LinkButton href={hrefOf("post", post.id, channelId)}>
      Open the post
    </LinkButton>
  );
  if (read === null) {
    return (
      <Do>
        <Button look="solid" onClick={show}>
          Read it here
        </Button>
        {open}
      </Do>
    );
  }
  const hasChanged =
    !isGone &&
    read !== post &&
    fingerprint(read.state) !== fingerprint(post.state);
  return (
    <>
      <div
        ref={text}
        tabIndex={-1}
        role="group"
        aria-label="The text to approve"
        className="outline-none"
      >
        <PostTexts post={read} only={channelId} />
      </div>
      {hasChanged && (
        <p
          role="alert"
          className="mt-3 flex flex-wrap items-center gap-3 border-l-4 border-mh-red pl-3"
        >
          Somebody has changed this post since you opened it.
          <Button onClick={show}>Show the new text</Button>
        </p>
      )}
      {isGone && (
        <p role="alert" className="mt-3 border-l-4 border-mh-red pl-3">
          {channelId === undefined
            ? happenedTo(post.state, room)
            : "Somebody else has answered this meanwhile."}
        </p>
      )}
      {isAsking ? (
        <AskForm
          read={read}
          channelId={channelId}
          isGone={isGone}
          onCancel={() => {
            flushSync(() => setAsking(false));
            ask.current?.querySelector("button")?.focus();
          }}
          onEnd={close}
        />
      ) : isGone ? (
        <Do>
          <Button look="solid" onClick={close}>
            Close
          </Button>
          {open}
        </Do>
      ) : (
        <Do>
          <Approve
            read={read}
            channelId={channelId}
            why={hasChanged ? "Read the new text first." : null}
            onEnd={close}
          />
          <div ref={ask} className="contents">
            <Button onClick={() => setAsking(true)}>Ask for changes</Button>
          </div>
          {open}
        </Do>
      )}
    </>
  );
}

function Approve({
  read,
  channelId,
  why,
  onEnd,
}: {
  read: PostDoc;
  channelId?: string;
  why: string | null;
  onEnd: () => void;
}) {
  const { actions } = useReady();
  const { times, channelName } = useRoom();
  const now = useMinute();
  const { act, isBusy } = useAct();

  async function approve() {
    const answer =
      channelId !== undefined
        ? await act(() => actions.approveDestination(read, channelId), {
            done: `Approved. It goes to ${channelName(channelId)} now.`,
          })
        : await act(() => actions.approve(read), {
            done(result, { posts }) {
              if (result === "waiting") {
                return "Approved. It still needs somebody else’s approval.";
              }
              // Its slot may have changed while it was being read.
              const state = posts.find(({ id }) => id === read.id)?.state;
              const at = state ? slotOf(state) : null;
              if (at !== null) {
                return `Approved. It goes out ${times.whenAt(at, now)}.`;
              }
              return state?.missedAt
                ? "Approved, but its slot has passed. Choose a new one."
                : "Approved. It still needs a slot.";
            },
          });
    if (answer.ok) onEnd();
  }
  return (
    <Button
      look="solid"
      busy={isBusy}
      busyLabel="Approving"
      why={why}
      onClick={() => void approve()}
    >
      Approve
    </Button>
  );
}
