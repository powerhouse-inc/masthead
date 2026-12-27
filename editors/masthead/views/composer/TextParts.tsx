/** What stands around a text: its length, its link, and which text it is. */
import { memo, useMemo } from "react";
import { compose } from "../../../../lib/compose.js";
import { renderMarkdown } from "../../../../lib/markdown.js";
import { writtenBy } from "../../lib/authors.js";
import type { Destination } from "../../lib/newsroom.js";
import { quoted } from "../../lib/standing.js";
import { joined } from "../../lib/time.js";
import { useRoom } from "../../lib/use-newsroom.js";
import type { Field } from "../../lib/words.js";
import { Button, useToaster } from "../../ui/index.js";
import { Counter, InkKey, Writers } from "./Counter.js";
import type { Draft, DraftView } from "./draft.js";
import type { Coloring } from "./InkField.js";
import type { Length } from "./limits.js";
import { marksOf, newWordsBy } from "./marks.js";
import { Problems } from "./Problems.js";
import type { TextPartProps } from "./TextPart.js";
import { fieldOf } from "./typed.js";
import { useSettled } from "./use-advice.js";

/** How long it is, what the colors say, and whose the new words are. */
export const Below = memo(function Below({
  text,
  coloring,
  length,
  whose,
  onWhose,
}: {
  text: string;
  coloring: Coloring;
  length: Length | undefined;
  whose: string | null;
  onWhose: (person: string | null) => void;
}) {
  const { approved, isMarked, authors, saved, me } = coloring;
  // Nobody reads a number that changes with every key.
  const settled = useSettled(text, 350);
  const marks = useMemo(() => {
    if (!isMarked) return [];
    const now = writtenBy(authors, saved, settled, me);
    const options = { approved, isMarked, authors: now };
    return marksOf(settled, { ...options, over: null, hasLink: false });
  }, [settled, approved, isMarked, authors, saved, me]);
  const hasNew = marks.some((one) => one.fresh && one.text.trim() !== "");
  const hasApproved = marks.some((one) => !one.fresh && one.text.trim() !== "");
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-mh-sm">
      <Counter length={length} />
      {isMarked && <InkKey hasNew={hasNew} hasApproved={hasApproved} />}
      <Writers writers={newWordsBy(marks)} whose={whose} onShow={onWhose} />
    </div>
  );
});

/** What `{link}` becomes, or a way to put it in. */
export function LinkHint({
  text,
  says,
  isPlain,
  isLocked,
  onInsert,
}: {
  text: string;
  says: string | null;
  isPlain: boolean;
  isLocked: boolean;
  onInsert: () => void;
}) {
  if (text.includes("{link}")) {
    return says ? (
      <p className="text-mh-sm wrap-anywhere text-mh-ink-soft">
        <span className="font-semibold text-mh-ink">{"{link}"}</span> becomes{" "}
        {says}
      </p>
    ) : null;
  }
  if (isPlain || isLocked) return null;
  return (
    <div>
      <Button look="blue" onClick={onInsert}>
        Put the link in
      </Button>
    </div>
  );
}

/** Which text this is, where the place doesn't have one of its own, or has. */
export function Shared({
  draft,
  view,
  place,
  field,
  isLocked,
}: {
  draft: Draft;
  view: DraftView;
  place: Destination;
  field: Field;
  isLocked: boolean;
}) {
  const room = useRoom();
  const { say } = useToaster();
  const { channelId, role } = place;
  const name = room.channelName(channelId);
  const own: Field = `text:${channelId}`;
  const isShort = room.moduleOf(channelId)?.content.shape === "short";
  if (field === own) {
    // What a teaser would say without it is only the title and the link.
    const without =
      role === "TEASER" ? "the title and the link" : "the post’s text";
    if (isLocked) return null;
    return (
      <p className="mb-3 flex flex-wrap items-center gap-x-3 text-mh-sm text-mh-ink-soft">
        This text is only for {name}.
        <button
          type="button"
          className="mh-link"
          onClick={() => {
            const undo = draft.replace(own, "", view.words[own] ?? "");
            say({
              text: `${name} gets ${without} now, for ${quoted(view.post)}.`,
              undo,
            });
          }}
        >
          Use {without} instead
        </button>
      </p>
    );
  }
  const sharing = view.post.state.destinations.filter(
    (other) =>
      other.channelId !== channelId && fieldOf(other, view.words) === "body",
  );
  if (role === "MAIN" && sharing.length === 0) return null;
  const names = joined(sharing.map((one) => room.channelName(one.channelId)));
  return (
    <p className="mb-3 flex flex-wrap items-center gap-x-3 text-mh-sm text-mh-ink-soft">
      {sharing.length > 0
        ? `This is the post’s text. ${names} ${sharing.length > 1 ? "use" : "uses"} it, too.`
        : "This is the post’s text."}
      {!isLocked && (
        <button
          type="button"
          className="mh-link"
          onClick={() => {
            const body = view.words.body ?? "";
            draft.write(
              own,
              isShort ? renderMarkdown(body).text : body,
              view.words[own] ?? "",
            );
          }}
          disabled={!view.words.body?.trim()}
        >
          Write another one for {name}
        </button>
      )}
    </p>
  );
}

/** A teaser that nobody has written yet. */
export function FromTitle({
  draft,
  view,
  advice: { typed, lengths, here },
  place: { channelId },
  isLocked,
  onWrite,
}: TextPartProps & { place: Destination; onWrite: () => void }) {
  const room = useRoom();
  const name = room.channelName(channelId);
  const module = room.moduleOf(channelId);
  const isThere = typed.state.destinations.some(
    (one) => one.channelId === channelId,
  );
  const text =
    module && isThere ? compose(typed.state, channelId, module).text : "";
  const own = view.words.title?.trim();
  return (
    <>
      <p className="mb-3 text-mh-sm text-mh-ink-soft">
        Nobody has written a text for {name}.{" "}
        {own
          ? "It goes out with the title and the link:"
          : "Without one it would go out with the title, and there is none yet."}
      </p>
      {text && (
        <p
          data-read="made"
          className="max-w-[68ch] border-l-4 border-mh-pencil-line pl-4 text-mh-lg wrap-anywhere whitespace-pre-line"
        >
          {text}
        </p>
      )}
      {!isLocked && (
        <div className="mt-4">
          <Button
            look="solid"
            onClick={() => {
              onWrite();
              const field: Field = `text:${channelId}`;
              draft.write(field, text || "{link}", view.words[field] ?? "");
            }}
          >
            Write a text for {name}
          </Button>
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-4 text-mh-sm">
        <Counter length={lengths.get(channelId)} />
      </div>
      <Problems found={here} spot="text" />
    </>
  );
}
