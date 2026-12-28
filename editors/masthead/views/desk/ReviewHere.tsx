/**
 * Reading a post on the Desk or in the Board's panel, and saying yes or no to
 * exactly that text.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { happenedTo } from "../../lib/happened.js";
import type { PostDoc, Refusal } from "../../lib/newsroom.js";
import { isSameText, shownOf, whyImagesWait } from "../../lib/outside.js";
import { hrefOf } from "../../lib/place.js";
import { approvedPlaceSays, approvedSays } from "../../lib/said.js";
import { useAct, useReady, useRoom, wordsOf } from "../../lib/use-newsroom.js";
import { useInbox } from "../../lib/use-inbox.js";
import { isCalm } from "../../lib/use-place.js";
import { mayAsk, whyNotApprove, whyNotReady } from "../../lib/verdicts.js";
import { Button, LinkButton } from "../../ui/index.js";
import { useSeen } from "../../ui/use-seen.js";
import { PostTexts } from "../PostTexts.js";
import { useRemembered } from "../composer/remember.js";
import { AskForm, Started } from "./AskForm.js";
import { useOpenRow, useReading } from "./open-rows.js";
import { Do } from "./Row.js";

export function ReviewHere({
  post,
  channelId,
  isOpen = false,
  inDialog = false,
  asks = false,
}: {
  post: PostDoc;
  /** Only this place, for a text that was changed on its way. */
  channelId?: string;
  /** The post is open on this screen, so nothing leads there. */
  isOpen?: boolean;
  /**
   * It was opened to be read, so the text is there at once. Refusals stand
   * beside the buttons, since nobody can get at a toast behind a dialog.
   */
  inDialog?: boolean;
  /** The question what should change is open from the start. */
  asks?: boolean;
}) {
  /** The post as it was opened. A verdict is about this text and no other. */
  const [read, setRead] = useState<PostDoc | null>(inDialog ? post : null);
  const [isAsking, setAsking] = useState(asks);
  // The same words as in the Composer, wherever somebody has begun them.
  const words = useRemembered(
    post.id,
    channelId === undefined ? "change" : `change ${channelId}`,
  );
  const hasStarted = words[0].trim() !== "";
  const { isGone: hasLeft, hold } = useOpenRow();
  const { wanted, want } = useReading();
  const text = useRef<HTMLDivElement>(null);
  const ask = useRef<HTMLDivElement>(null);
  const verdict = useRef<HTMLDivElement>(null);
  // Nobody approves what hasn't been on their screen, here as in the Composer.
  const seen = useSeen(text, read !== null);
  const room = useRoom();
  const shown = useMemo(() => shownOf(read, post), [read, post]);
  /** Nobody can say anything about it any more, not even no. */
  const isGone = hasLeft && !mayAsk(post.state, room, channelId);

  /** Shows the text as it is now, and takes the keyboard there. */
  const show = useCallback(() => {
    flushSync(() => setRead(post));
    hold(true);
    text.current?.focus({ preventScroll: true });
  }, [post, hold]);
  useEffect(() => {
    if (inDialog) text.current?.focus({ preventScroll: true });
  }, [inDialog]);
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

  const open = !isOpen && (
    <LinkButton href={hrefOf("post", post.id, channelId)}>
      Open the post
    </LinkButton>
  );
  if (read === null || shown === null) {
    return (
      <Do>
        <Button look="solid" onClick={show}>
          Read it here
        </Button>
        {open}
      </Do>
    );
  }
  /** To the next thing that is new, or to the button once there is none. */
  function readOn() {
    if (seen.goOn()) text.current?.focus({ preventScroll: true });
    else verdict.current?.focus();
  }
  const hasChanged = !isGone && !isSameText(read, post);
  return (
    <>
      <div
        ref={text}
        tabIndex={-1}
        role="group"
        aria-label="The text to approve"
        className="outline-none"
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.target !== event.currentTarget) {
            return;
          }
          event.preventDefault();
          readOn();
        }}
      >
        <PostTexts post={shown} only={channelId} />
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
          text={words}
          autoFocus={!asks}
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
        <>
          <div className="mt-3">
            <Started words={words[0]} />
          </div>
          <div
            ref={verdict}
            tabIndex={-1}
            role="group"
            aria-label="Your answer"
          >
            <Do>
              <Approve
                // With the notices that have come in since, which are to be read.
                read={shown}
                channelId={channelId}
                isLeft={seen.isLeft}
                isAllSeen={seen.isAllSeen}
                onRead={readOn}
                why={
                  hasChanged
                    ? "Read the new text first."
                    : (whyNotApprove(post.state, room, channelId) ??
                      whyImagesWait(post) ??
                      whyNotReady(post.state, room, channelId))
                }
                inDialog={inDialog}
                onEnd={() => {
                  words[1]("");
                  close();
                }}
              />
              <div ref={ask} className="contents">
                <Button onClick={() => setAsking(true)}>
                  {hasStarted ? "Go on writing" : "Ask for changes"}
                </Button>
              </div>
              {open}
              {hasLeft && <Button onClick={close}>Close</Button>}
            </Do>
          </div>
        </>
      )}
    </>
  );
}

function Approve({
  read,
  channelId,
  why,
  isLeft,
  isAllSeen,
  onRead,
  inDialog,
  onEnd,
}: {
  read: PostDoc;
  channelId?: string;
  why: string | null;
  /** Something hasn't been on the screen, as far as the page knows. */
  isLeft: boolean;
  /** Whether everything has, at this very moment. */
  isAllSeen: () => boolean;
  /** Leads to what hasn't been on the screen. */
  onRead: () => void;
  inDialog: boolean;
  onEnd: () => void;
}) {
  const { actions } = useReady();
  const room = useRoom();
  const { act, isBusy } = useAct(read);
  const inbox = useInbox();
  const [refusal, setRefusal] = useState<string | null>(null);
  const refused = inDialog
    ? (why: Refusal) => setRefusal(wordsOf(why))
    : undefined;

  async function approve() {
    setRefusal(null);
    // It may have come in since the page looked last.
    if (!isAllSeen()) return onRead();
    const step =
      channelId === undefined
        ? ({ is: "approve" } as const)
        : ({ is: "place", channelId } as const);
    // Its slot may have changed while it was read.
    if (!(await inbox(read.id, step))) return;
    /** The post as it is now. */
    const current = (posts: readonly PostDoc[]) =>
      posts.find(({ id }) => id === read.id) ?? read;
    const answer =
      channelId !== undefined
        ? await act(() => actions.approveDestination(read, channelId), {
            done: (verdict, { posts }, now) =>
              approvedPlaceSays(verdict, current(posts), channelId, room, now),
            refused,
          })
        : await act(() => actions.approve(read), {
            done: (verdict, { posts }, now) =>
              approvedSays(verdict, current(posts), room, now),
            refused,
          });
    if (answer.ok) onEnd();
  }
  return (
    <>
      {refusal !== null && (
        <p
          role="alert"
          className="w-full border-l-4 border-mh-red pl-3 font-semibold text-mh-red"
        >
          {refusal}
        </p>
      )}
      {why === null && isLeft && !isBusy ? (
        <Button look="solid" onClick={onRead}>
          Read the rest first
        </Button>
      ) : (
        <Button
          decides
          look="solid"
          busy={isBusy}
          busyLabel="Approving"
          // Once it is there, but not answered yet, one has approved it already.
          why={isBusy ? null : why}
          onClick={() => void approve()}
        >
          Approve
        </Button>
      )}
    </>
  );
}
