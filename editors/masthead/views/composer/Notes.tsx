/** What people have said about the post, verdicts and notes in one line of time. */
import type { FormEvent, KeyboardEvent } from "react";
import { can } from "../../../../lib/roles.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { capital } from "../../lib/time.js";
import {
  useAct,
  useMinute,
  useReady,
  useRoom,
} from "../../lib/use-newsroom.js";
import { Button, Field, IconButton } from "../../ui/index.js";
import { useRemembered } from "./remember.js";

interface Said {
  key: string;
  who: string;
  at: number;
  text: string | null;
  /** What it was, if it wasn't a note. */
  deed: string | null;
  commentId: string | null;
}

const saidIn = ({ comments, reviews }: PostDoc["state"]): Said[] =>
  [
    ...comments.map(({ id, author, text, at }) => ({
      key: id,
      who: author.id,
      at: Date.parse(at),
      text,
      deed: null,
      commentId: id,
    })),
    ...reviews.map(({ id, reviewer, verdict, comment, at }) => ({
      key: id,
      who: reviewer.id,
      at: Date.parse(at),
      text: comment?.trim() ? comment : null,
      deed: verdict === "APPROVE" ? "approved it" : "asked for a change",
      commentId: null,
    })),
  ].toSorted((one, other) => one.at - other.at);

export function Notes({ post }: { post: PostDoc }) {
  const { actions } = useReady();
  const room = useRoom();
  const now = useMinute();
  const { act, isBusy } = useAct();
  const [note, setNote] = useRemembered(post.id, "note");
  const all = saidIn(post.state);

  async function send(event?: FormEvent) {
    event?.preventDefault();
    const words = note.trim();
    if (!words || isBusy) return;
    const answer = await act(() => actions.comment(post.id, words));
    if (answer.ok) setNote("");
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.shiftKey) return;
    if (event.nativeEvent.isComposing) return;
    event.preventDefault();
    void send();
  }
  return (
    <div>
      <h2 className="font-semibold">Notes</h2>
      {all.length > 0 && (
        <ul className="mt-2 grid gap-3">
          {all.map(({ key, who, at, text, deed, commentId }) => (
            <li key={key} className="flex items-start gap-1 text-mh-sm">
              <div className="min-w-0 flex-1 wrap-anywhere">
                <b className="font-semibold">
                  {capital(room.shortName(who))}
                  {deed && ` ${deed}`}
                </b>{" "}
                <span className="text-mh-ink-soft">
                  {room.times.when(at, now)}
                </span>
                {text && <p className="whitespace-pre-line">{text}</p>}
              </div>
              {commentId &&
                can(room.me.role, "removeComment", who === room.me.id) && (
                  <span className="-my-2">
                    <IconButton
                      icon="close"
                      label={`Remove the note of ${room.times.when(at, now)}`}
                      onClick={() =>
                        void act(
                          () => actions.removeComment(post.id, commentId),
                          {
                            done: "Removed.",
                            // Only one's own words can be said again.
                            undo:
                              who === room.me.id && text !== null
                                ? () => actions.comment(post.id, text)
                                : undefined,
                          },
                        )
                      }
                    />
                  </span>
                )}
            </li>
          ))}
        </ul>
      )}
      <form className="mt-3 grid gap-2" onSubmit={(event) => void send(event)}>
        <Field
          as="textarea"
          rows={note.includes("\n") ? 3 : 1}
          label="Write a note"
          hideLabel
          placeholder="Write a note, Enter to send"
          value={note}
          onChange={({ target }) => setNote(target.value)}
          onKeyDown={onKeyDown}
        />
        {note.trim() && (
          <div>
            <Button type="submit" busy={isBusy}>
              Send the note
            </Button>
          </div>
        )}
      </form>
    </div>
  );
}
