/** What people have said about the post, verdicts and notes in one line of time. */
import type { FormEvent, KeyboardEvent } from "react";
import { can } from "../../../../lib/roles.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { quoted } from "../../lib/standing.js";
import { capital } from "../../lib/time.js";
import {
  useAct,
  useMinute,
  useReady,
  useRoom,
  refusalSays,
} from "../../lib/use-newsroom.js";
import { Button, Field, IconButton, useToaster } from "../../ui/index.js";
import { useOutbox } from "./drafts.js";
import { OnlyOnPage } from "./OnlyOnPage.js";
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
  const { act } = useAct(post);
  const { say } = useToaster();
  const [note, setNote, isKept] = useRemembered(post.id, "note");
  const [sending, outbox] = useOutbox(post.id);
  const all = saidIn(post.state);

  async function send(event?: FormEvent) {
    event?.preventDefault();
    const answer = await outbox.send();
    if (answer && !answer.ok) {
      say({
        text: `${refusalSays(answer.error, post)} Your note is back in its field.`,
        isRefusal: true,
      });
    }
  }
  /** Only one's own words can be said again, and they stay if that fails. */
  async function sayAgain(text: string) {
    const answer = await actions.comment(post.id, text);
    if (!answer.ok) outbox.back(text);
    return answer;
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
      {all.length + sending.length > 0 && (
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
                            done: `Removed the note on ${quoted(post)}.`,
                            undo:
                              who === room.me.id && text !== null
                                ? () => sayAgain(text)
                                : undefined,
                          },
                        )
                      }
                    />
                  </span>
                )}
            </li>
          ))}
          {sending.map((text, index) => (
            <li key={index} className="text-mh-sm wrap-anywhere">
              <b className="font-semibold">
                {capital(room.shortName(room.me.id))}
              </b>{" "}
              <span className="text-mh-ink-soft">Sending</span>
              <p className="whitespace-pre-line">{text}</p>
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
        {!isKept && <OnlyOnPage />}
        {note.trim() && (
          <div>
            <Button type="submit">Send the note</Button>
          </div>
        )}
      </form>
    </div>
  );
}
