/** Reading a post on the Desk, and saying yes or no to exactly that text. */
import { useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { fingerprint } from "../../../../document-models/post/fingerprint.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import {
  useAct,
  useMinute,
  useReady,
  useRoom,
} from "../../lib/use-newsroom.js";
import { slotOf } from "../../lib/standing.js";
import { Button, Field, LinkButton } from "../../ui/index.js";
import { PostTexts } from "../PostTexts.js";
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
  const text = useRef<HTMLDivElement>(null);
  /** Shows the text as it is now, and takes the keyboard there. */
  const show = () => {
    flushSync(() => setRead(post));
    text.current?.focus({ preventScroll: true });
  };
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
    read !== post && fingerprint(read.state) !== fingerprint(post.state);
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
        {read.state.media.length > 0 && (
          <p className="mt-2 text-mh-sm">
            Your approval covers{" "}
            {read.state.media.length > 1
              ? "the images and videos"
              : "the image"}
            , too. Open the post to look at{" "}
            {read.state.media.length > 1 ? "them" : "it"}.
          </p>
        )}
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
      {isAsking ? (
        <AskForm
          read={read}
          channelId={channelId}
          onEnd={() => setAsking(false)}
        />
      ) : (
        <Do>
          <Approve
            read={read}
            channelId={channelId}
            why={hasChanged ? "Read the new text first." : null}
          />
          <Button onClick={() => setAsking(true)}>Ask for changes</Button>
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
}: {
  read: PostDoc;
  channelId?: string;
  why: string | null;
}) {
  const { actions } = useReady();
  const { times, channelName } = useRoom();
  const now = useMinute();
  const { act, isBusy } = useAct();
  const at = slotOf(read.state);

  function approve() {
    if (channelId !== undefined) {
      return act(() => actions.approveDestination(read, channelId), {
        done: `Approved. It goes to ${channelName(channelId)} now.`,
      });
    }
    return act(() => actions.approve(read), {
      done: (result) =>
        result === "waiting"
          ? "Approved. It still needs somebody else’s approval."
          : at === null
            ? read.state.missedAt
              ? "Approved, but its slot has passed. Choose a new one."
              : "Approved. It still needs a slot."
            : `Approved. It goes out ${times.whenAt(at, now)}.`,
    });
  }
  return (
    <Button look="solid" busy={isBusy} why={why} onClick={() => void approve()}>
      Approve
    </Button>
  );
}

function AskForm({
  read,
  channelId,
  onEnd,
}: {
  read: PostDoc;
  channelId?: string;
  onEnd: () => void;
}) {
  const { actions } = useReady();
  const { shortName, me } = useRoom();
  const { act, isBusy } = useAct();
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const author = read.state.author?.id ?? "";
  const name = author === me.id ? "the others" : shortName(author);

  function send(event: FormEvent) {
    event.preventDefault();
    if (comment.trim() === "") {
      setError("Say what should change.");
      return;
    }
    const task = () =>
      channelId === undefined
        ? actions.requestChanges(read, comment.trim())
        : actions.requestDestinationChanges(read, channelId, comment.trim());
    void act(task, {
      done: `Sent back to ${name}.`,
      refused: ({ message }) => setError(message),
    });
  }
  return (
    <form className="mt-2.5" onSubmit={send} noValidate>
      <Field
        as="textarea"
        label="What should change?"
        placeholder="Say what and why. Everybody who wrote it sees it on their desk."
        value={comment}
        error={error}
        autoFocus
        onChange={(event) => setComment(event.target.value)}
      />
      <Do>
        <Button look="solid" type="submit" busy={isBusy}>
          Send it back
        </Button>
        <Button onClick={onEnd}>Cancel</Button>
      </Do>
    </form>
  );
}
