/** What should change, in the reviewer's words. They are never thrown away. */
import { useState, type FormEvent } from "react";
import type { Answering, PostDoc } from "../../lib/newsroom.js";
import { useAct, useReady, useRoom, wordsOf } from "../../lib/use-newsroom.js";
import { Button, Field } from "../../ui/index.js";
import { Do } from "./Row.js";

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
  text?: [comment: string, setComment: (comment: string) => void];
  /** Another way to send it back, such as after saving first. */
  send?: (words: string) => Answering;
  /** Off where the text above it comes first. */
  autoFocus?: boolean;
  onCancel: () => void;
  onEnd: () => void;
}) {
  const { actions } = useReady();
  const { shortName, me } = useRoom();
  const { act, isBusy } = useAct();
  const own = useState("");
  const [comment, setComment] = text ?? own;
  const [error, setError] = useState<string | null>(null);
  const words = comment.trim();
  const author = read.state.author?.id ?? "";
  const name = author === me.id ? "the others" : shortName(author);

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
      done: `Sent back to ${name}.`,
      refused: (refusal) => setError(wordsOf(refusal)),
    });
    if (!answer.ok) return;
    setComment("");
    onEnd();
  }
  async function keep() {
    const answer = await act(() => actions.comment(read.id, words), {
      done: "Your words are a comment on the post now.",
      refused: (refusal) => setError(wordsOf(refusal)),
    });
    if (!answer.ok) return;
    setComment("");
    onEnd();
  }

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
