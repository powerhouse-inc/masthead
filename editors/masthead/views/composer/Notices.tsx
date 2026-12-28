/** What a person has to know before they go on writing. */
import { memo, useState, type ReactNode } from "react";
import type { PostDoc } from "../../lib/newsroom.js";
import { channelTrouble, inSentence } from "../../lib/places.js";
import type { Room } from "../../lib/room.js";
import { quoted } from "../../lib/standing.js";
import { joined } from "../../lib/time.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { fieldsOf, type Field } from "../../lib/words.js";
import { Button, useToaster } from "../../ui/index.js";
import type { Draft, DraftView, Kept, Leftover } from "./draft.js";
import { useOlder } from "./drafts.js";
import { isLocked, textsOf, type Texts } from "./fields.js";
import { fieldName } from "./naming.js";
import {
  canRewrite,
  joinRewrites,
  rewritesOf,
  withRewrite,
} from "./refused.js";
import { useRemembered } from "./remember.js";
import { Versions } from "./Versions.js";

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

/** Where words are that have no place in the text. */
export const NOTICES = "mh-cx-notices";

export const Notices = memo(function Notices({
  draft,
  view,
}: {
  draft: Draft;
  view: DraftView;
}) {
  const room = useRoom();
  const { say } = useToaster();
  const { older, takeIn, forget } = useOlder(draft);
  const { leftovers } = view;
  const gone = `Your words for ${quoted(view.post)} are thrown away.`;
  return (
    <div id={NOTICES} className="grid gap-2 not-empty:mt-4">
      <LostRewrites post={view.post} />
      {older.map((one) => (
        <OlderWords
          key={one.key}
          kept={one.kept}
          post={view.post}
          fields={draft.stillNew(one.kept)}
          onTake={() => takeIn(one)}
          onForget={() => say({ text: gone, undo: forget(one) })}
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
                  say({ text: gone, undo });
                }}
              >
                Throw it away
              </Button>
            </>
          }
        >
          <b className="font-semibold">{leftoverSays(left, view.post, room)}</b>
          <Excerpt text={left.text} />
        </Notice>
      ))}
    </div>
  );
});

/**
 * New texts for places that had refused the post, once somebody else was faster
 * or the channel is off. Their form is gone, and the words aren't.
 */
function LostRewrites({ post }: { post: PostDoc }) {
  const room = useRoom();
  const { say } = useToaster();
  const [kept, keep] = useRemembered(post.id, "refused");
  const { state } = post;
  return rewritesOf(kept)
    .filter(({ channelId }) => !canRewrite(state, channelId, room))
    .map(({ channelId, change }) => {
      const name = inSentence(channelId, room);
      const trouble = channelTrouble(channelId, room);
      return (
        <Notice
          key={channelId}
          isRed
          actions={
            <>
              <CopyButton text={change.text} />
              <Button
                look="quiet"
                onClick={() => {
                  keep((now) => withRewrite(now, channelId, null));
                  say({
                    text: `Your new text of ${quoted(post)} for ${name} is thrown away.`,
                    // Another one may have been begun since.
                    undo: () =>
                      keep((now) =>
                        joinRewrites(withRewrite("", channelId, change), now),
                      ),
                  });
                }}
              >
                Throw it away
              </Button>
            </>
          }
        >
          <b className="font-semibold">
            {trouble === null
              ? `Your new text for ${name} wasn’t sent, as somebody has gone on with it.`
              : `${trouble}. Your new text for ${name} waits here until that is over.`}
          </b>
          <Excerpt text={change.text} />
        </Notice>
      );
    });
}

export const Excerpt = ({ text }: { text: string }) => (
  <p className="mt-1 max-h-40 max-w-[68ch] overflow-y-auto text-mh-sm whitespace-pre-line">
    {text}
  </p>
);

export function leftoverSays(
  { field, why }: Leftover,
  { state }: PostDoc,
  room: Room,
): string {
  const name = fieldName(field, room);
  if (why === "gone") {
    return `This isn’t part of the post any more. Your words for ${name} weren’t saved:`;
  }
  if (why === "close") {
    return `Somebody has just changed the same place in ${name}. These words of yours don’t fit there any more:`;
  }
  if (why === "older") {
    return `These words for ${name} are from an earlier visit and don’t fit what is there now:`;
  }
  if (why === "undone") {
    return `You have taken these words for ${name} back, and they don’t fit what is there now:`;
  }
  if (state.status === "ARCHIVED") {
    return `The post was archived before your last words were saved, so they aren’t in ${name}:`;
  }
  return `The post went on its way before your last words were saved, so they aren’t in ${name}:`;
}

/** From a page that crashed, or was closed while it was offline. */
function OlderWords({
  kept,
  post,
  fields,
  onTake,
  onForget,
}: {
  kept: Kept;
  post: PostDoc;
  fields: readonly Field[];
  onTake: () => void;
  onForget: () => void;
}) {
  const room = useRoom();
  const now = useMinute();
  const [isShown, setShown] = useState(true);
  const { mine, leftovers } = kept;
  const saved = textsOf(post.state) as Partial<Texts>;
  const versions = [
    ...fieldsOf(mine).map((field) => ({ field, text: mine[field] ?? "" })),
    ...leftovers,
  ]
    .filter(({ field }) => fields.includes(field))
    .map(({ field, text }) => ({
      ...{ field, mine: text, theirs: saved[field] ?? null },
    }));
  const names = joined([...new Set(fields)].map((one) => fieldName(one, room)));
  const isClosed = isLocked(post.state);
  return (
    <Notice
      isUrgent
      actions={
        <>
          {isClosed ? (
            versions.map(({ field, mine: text }) => (
              <CopyButton key={`${field} ${text}`} text={text} />
            ))
          ) : (
            <Button look="solid" onClick={onTake}>
              Put yours in
            </Button>
          )}
          <Button aria-expanded={isShown} onClick={() => setShown(!isShown)}>
            {isShown ? "Hide both" : "Look at both"}
          </Button>
          <Button look="quiet" onClick={onForget}>
            Throw yours away
          </Button>
        </>
      }
    >
      <b className="font-semibold">
        This device has words of yours that aren’t saved.
      </b>{" "}
      You wrote them {room.times.when(kept.at, now)}: {names}.{" "}
      {isClosed
        ? "The post can’t be changed any more. Copy what you need."
        : "The post has changed since, so choose which version it is to have."}
      {isShown && <Versions versions={versions} />}
    </Notice>
  );
}
