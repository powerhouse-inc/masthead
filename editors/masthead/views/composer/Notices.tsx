/** What a person has to know before they go on writing. */
import { memo, useState, type ReactNode } from "react";
import type { Room } from "../../lib/room.js";
import { capital, joined } from "../../lib/time.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { slotOf } from "../../lib/standing.js";
import { fieldsOf, type Field } from "../../lib/words.js";
import { Button, useToaster } from "../../ui/index.js";
import type { Draft, DraftView, Kept, Leftover } from "./draft.js";
import { useOlder } from "./drafts.js";
import { fieldName, newsSays } from "./naming.js";

function Notice({
  children,
  actions,
  isRed = false,
  isUrgent = false,
}: {
  children: ReactNode;
  actions: ReactNode;
  isRed?: boolean;
  isUrgent?: boolean;
}) {
  return (
    <div
      className="mh-notice"
      data-red={isRed || undefined}
      role={isUrgent ? "alert" : "status"}
    >
      <div className="min-w-0 flex-[1_1_18rem] wrap-anywhere">{children}</div>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </div>
  );
}

const copy = (text: string) => navigator.clipboard.writeText(text);

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const { say } = useToaster();
  return (
    <Button
      icon="copy"
      onClick={() =>
        void copy(text).then(
          () => say({ text: "Copied." }),
          () =>
            say({
              text: "This browser doesn’t let the app copy. Mark the text and copy it.",
              isRefusal: true,
            }),
        )
      }
    >
      {label ?? "Copy"}
    </Button>
  );
}

export const Notices = memo(function Notices({
  draft,
  view,
  onShow,
}: {
  draft: Draft;
  view: DraftView;
  /** Goes to the text that somebody has changed. */
  onShow: (field: Field, by: readonly string[]) => void;
}) {
  const room = useRoom();
  const { say } = useToaster();
  const { older, takeIn, forget } = useOlder(draft);
  const { news, leftovers, post } = view;
  const words = news.find((one) => one.what === "words");
  return (
    <div className="grid gap-2 not-empty:mt-4">
      {view.saving.is === "held" && <Held draft={draft} view={view} />}
      {news.length > 0 && (
        <Notice
          actions={
            <>
              {words && (
                <Button
                  onClick={() => {
                    onShow(words.field, words.by);
                    draft.read();
                  }}
                >
                  Show me
                </Button>
              )}
              <Button look="quiet" onClick={draft.read}>
                I’ve seen it
              </Button>
            </>
          }
        >
          {newsSays(news, room, post.state)}
        </Notice>
      )}
      {older.map((one) => (
        <OlderWords
          key={one.key}
          kept={one.kept}
          fields={draft.stillNew(one.kept)}
          onTake={() => takeIn(one)}
          onForget={() => say({ text: "Thrown away.", undo: forget(one) })}
        />
      ))}
      {leftovers.map((left) => (
        <Notice
          key={`${left.field} ${left.text}`}
          isRed
          isUrgent
          actions={
            <>
              <CopyButton text={left.text} />
              <Button
                look="quiet"
                onClick={() => {
                  const undo = draft.drop(left.field, left.text);
                  say({ text: "Thrown away.", undo });
                }}
              >
                Throw it away
              </Button>
            </>
          }
        >
          <b className="font-semibold">{leftoverSays(left, room)}</b>
          <Excerpt text={left.text} />
        </Notice>
      ))}
    </div>
  );
});

const Excerpt = ({ text }: { text: string }) => (
  <p className="mt-1 max-h-40 max-w-[68ch] overflow-y-auto text-mh-sm whitespace-pre-line">
    {text}
  </p>
);

function leftoverSays({ field, why }: Leftover, room: Room): string {
  const name = fieldName(field, room);
  if (why === "gone") {
    return `Somebody took this out of the post while you were writing ${name}. Your words aren’t saved:`;
  }
  if (why === "older") {
    return `These words for ${name} are from an earlier visit and don’t fit what is there now:`;
  }
  return `The post went on its way before your last words were saved, so they aren’t in ${name}:`;
}

/** The first change to a text that is approved. */
function Held({ draft, view }: { draft: Draft; view: DraftView }) {
  const { times } = useRoom();
  const now = useMinute();
  const { say } = useToaster();
  const at = slotOf(view.post.state);
  const when = at === null ? "" : ` and goes out ${times.whenAt(at, now)}`;
  return (
    <Notice
      isUrgent
      actions={
        <>
          <Button look="solid" onClick={draft.consent}>
            Save my change
          </Button>
          <Button
            onClick={() => {
              const back = draft.revert();
              say({
                text: "The approved text is back.",
                undo: back,
              });
            }}
          >
            Undo it
          </Button>
        </>
      }
    >
      <b className="font-semibold">Your change isn’t saved yet.</b> The post is
      approved{when}. With your change, somebody has to approve it again first.
    </Notice>
  );
}

/** From a page that crashed, or was closed while it was offline. */
function OlderWords({
  kept,
  fields,
  onTake,
  onForget,
}: {
  kept: Kept;
  fields: readonly Field[];
  onTake: () => void;
  onForget: () => void;
}) {
  const room = useRoom();
  const now = useMinute();
  const [isShown, setShown] = useState(false);
  const { mine, leftovers } = kept;
  const texts = [
    ...fieldsOf(mine).map((field) => ({ field, text: mine[field] ?? "" })),
    ...leftovers,
  ].filter(({ field }) => fields.includes(field));
  const names = joined([...new Set(fields)].map((one) => fieldName(one, room)));
  return (
    <Notice
      actions={
        <>
          <Button look="solid" onClick={onTake}>
            Put them in
          </Button>
          <Button aria-expanded={isShown} onClick={() => setShown(!isShown)}>
            {isShown ? "Hide them" : "Look at them"}
          </Button>
          <Button look="quiet" onClick={onForget}>
            Throw them away
          </Button>
        </>
      }
    >
      <b className="font-semibold">
        This device has words of yours that weren’t saved.
      </b>{" "}
      You wrote them {room.times.when(kept.at, now)}: {names}.
      {isShown &&
        texts.map(({ field, text }) => (
          <div key={`${field} ${text}`} className="mt-2">
            <span className="text-mh-sm text-mh-ink-soft">
              {capital(fieldName(field, room))}
            </span>
            <Excerpt text={text || "Nothing: you had emptied it."} />
          </div>
        ))}
    </Notice>
  );
}
