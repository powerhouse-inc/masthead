/** What should change, in the reviewer's words. They are never thrown away. */
import { useState, type FormEvent } from "react";
import type { Answering, PostDoc } from "../../lib/newsroom.js";
import { useAct, useReady, useRoom, wordsOf } from "../../lib/use-newsroom.js";
import { hasApproved } from "../../lib/verdicts.js";
import { sentBackSays } from "../../lib/said.js";
import { quoted } from "../../lib/standing.js";
import { Button, Field } from "../../ui/index.js";
import { OnlyOnPage } from "../composer/OnlyOnPage.js";
import { Do, Quote } from "./Row.js";

const LONG = 80;

/** What somebody has begun to write, beside the button that approves. */
export function Started({ words }: { words: string }) {
  const started = words.trim();
  if (started === "") return null;
  return (
    <div>
      <p>
        You have started to write what should change. If you approve the post,
        that is thrown away.
      </p>
      <Quote>
        {started.length > LONG
          ? `${started.slice(0, LONG).trimEnd()}…`
          : started}
      </Quote>
    </div>
  );
}

export function AskForm({
  read,
  channelId,
  isGone,
  text,
  send: sendIt,
  autoFocus = true,
  onCancel,
  onEnd,
}: {
  read: PostDoc;
  channelId?: string;
  /** Somebody else has answered meanwhile, so it can't be sent back any more. */
  isGone: boolean;
  /** Where the words are kept, if they are to outlive the form. */
  text?: [
    comment: string,
    setComment: (comment: string) => void,
    isKept?: boolean,
  ];
  /** Another way to send it back, such as after saving first. */
  send?: (words: string) => Answering;
  /** Off where the text above it comes first. */
  autoFocus?: boolean;
  onCancel: () => void;
  onEnd: () => void;
}) {
  const { actions } = useReady();
  const room = useRoom();
  const { act, isBusy } = useAct();
  const own = useState("");
  const [comment, setComment, isKept = true] = text ?? own;
  const [error, setError] = useState<string | null>(null);
  const words = comment.trim();

  async function send(event: FormEvent) {
    event.preventDefault();
    if (words === "") {
      setError("Say what should change.");
      return;
    }
    const task = () =>
      sendIt
        ? sendIt(words)
        : channelId === undefined
          ? actions.requestChanges(read, words)
          : actions.requestDestinationChanges(read, channelId, words);
    const answer = await act(task, {
      done: sentBackSays(read, room),
      refused: (refusal) => setError(wordsOf(refusal)),
    });
    if (!answer.ok) return;
    setComment("");
    onEnd();
  }
  async function keep() {
    const answer = await act(() => actions.comment(read.id, words), {
      done: `Your words are a comment on ${quoted(read)} now.`,
      refused: (refusal) => setError(wordsOf(refusal)),
    });
    if (!answer.ok) return;
    setComment("");
    onEnd();
  }

  // They would hear only afterwards that it is gone.
  const takesBack =
    channelId === undefined && !isGone && hasApproved(read.state, room);
  return (
    <form className="mt-2.5" onSubmit={(event) => void send(event)} noValidate>
      <Field
        as="textarea"
        label="What should change?"
        placeholder="Say what and why. Everybody who wrote it sees it on their desk."
        value={comment}
        error={error}
        autoFocus={autoFocus}
        // What was typed after it was sent would go with the form.
        readOnly={isBusy}
        onChange={(event) => setComment(event.target.value)}
      />
      {!isKept && <OnlyOnPage />}
      {takesBack && (
        <p className="mt-2 text-mh-sm">
          You have approved it. Sent back, it needs your approval again.
        </p>
      )}
      <Do>
        {isGone && !isBusy ? (
          <>
            {words !== "" && (
              <Button look="solid" onClick={() => void keep()}>
                Keep it as a comment
              </Button>
            )}
            <Button
              onClick={() => {
                setComment("");
                onEnd();
              }}
            >
              {words === "" ? "Close" : "Throw it away"}
            </Button>
          </>
        ) : (
          <>
            <Button
              decides
              look="solid"
              type="submit"
              busy={isBusy}
              busyLabel="Sending"
            >
              Send it back
            </Button>
            <Button onClick={onCancel}>Cancel</Button>
          </>
        )}
      </Do>
    </form>
  );
}
