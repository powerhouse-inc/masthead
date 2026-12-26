/** The text of the open place, with its keys, its length and what is wrong. */
import {
  memo,
  useCallback,
  useId,
  useMemo,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { compose } from "../../../../lib/compose.js";
import { renderMarkdown } from "../../../../lib/markdown.js";
import { writtenBy } from "../../lib/authors.js";
import type { Destination } from "../../lib/newsroom.js";
import { joined } from "../../lib/time.js";
import { useRoom } from "../../lib/use-newsroom.js";
import type { Field } from "../../lib/words.js";
import { Button, useToaster } from "../../ui/index.js";
import type { Advice } from "./use-advice.js";
import { Clashes } from "./Clashes.js";
import { Counter, InkKey, Writers } from "./Counter.js";
import type { Draft, DraftView } from "./draft.js";
import { InkField, type Coloring } from "./InkField.js";
import { overFrom, type Length } from "./limits.js";
import { mainLink } from "./link.js";
import { marksOf, newWordsBy } from "./marks.js";
import type { Caret } from "./PreviewPart.js";
import { Problems } from "./Problems.js";
import { fieldOf } from "./typed.js";
import { isAddress, linked, marked, typeInto, withLink } from "./typing.js";

export interface TextPartProps {
  draft: Draft;
  view: DraftView;
  advice: Advice;
  /** Null for a post without a place. */
  place: Destination | null;
  coloring: (field: Field) => Coloring;
  isLocked: boolean;
  whose: string | null;
  onWhose: (person: string | null) => void;
  onCaret: (caret: Caret) => void;
  /** Takes the files, or false if they are none that a post can have. */
  onFiles: (files: readonly File[]) => boolean;
  input: RefObject<HTMLTextAreaElement | null>;
}

export const TextPart = memo(function TextPart(props: TextPartProps) {
  const { place, view } = props;
  const field = place ? fieldOf(place, view.words) : "body";
  /** Somebody has asked for the field, and it is there a moment later. */
  const isAwaited = useRef(false);
  const onStart = useCallback((area: HTMLTextAreaElement) => {
    if (!isAwaited.current) return;
    isAwaited.current = false;
    area.focus();
    area.setSelectionRange(0, 0);
  }, []);
  return field === null && place ? (
    <FromTitle
      {...props}
      place={place}
      onWrite={() => {
        isAwaited.current = true;
      }}
    />
  ) : (
    <Editor {...props} field={field ?? "body"} onStart={onStart} />
  );
});

function Editor({
  draft,
  view,
  advice,
  place,
  field,
  coloring,
  isLocked,
  whose,
  onWhose,
  onCaret,
  onFiles,
  input,
  onStart,
}: TextPartProps & {
  field: Field;
  onStart: (area: HTMLTextAreaElement) => void;
}) {
  const room = useRoom();
  const id = useId();
  const { typed, lengths, here } = advice;
  const channelId = place?.channelId ?? "";
  const module = place ? room.moduleOf(channelId) : undefined;
  const isShort = module?.content.shape === "short";
  const isTeaser = place?.role === "TEASER";
  const max = lengths.get(channelId)?.max ?? null;

  // Marked where it is too long, if what is typed is what is counted.
  const isCounted =
    (field !== "body" || !isShort) && module?.content.counts !== "markdown";
  const count = isCounted ? module?.content.count : undefined;
  const overIn = useMemo(
    () =>
      max !== null && count
        ? (text: string) => overFrom(text, max, count)
        : undefined,
    [max, count],
  );

  const { onKeyDown, onPaste } = keysFor({ isLocked, isShort, onFiles });
  const name = place ? room.channelName(channelId) : "";
  const refusal = view.refused.get(field);
  return (
    <>
      <Clashes draft={draft} view={view} field={field} />
      {place && (
        <Shared
          draft={draft}
          view={view}
          place={place}
          field={field}
          isLocked={isLocked}
        />
      )}
      <InkField
        key={field}
        input={input}
        onStart={onStart}
        draft={draft}
        field={field}
        coloring={coloring(field)}
        label={field === "body" ? "Text" : `Text for ${name}`}
        placeholder={
          field === "body" ? "Start writing" : `What should ${name} say?`
        }
        isLocked={isLocked}
        className="mh-cx-body"
        isShort={field !== "body"}
        isWrong={refusal !== undefined}
        overIn={overIn}
        hasLink={isTeaser || place?.role === "COPY"}
        hasKeys={!isShort}
        whose={whose}
        describedBy={id}
        spellCheck
        lang={room.publication.language ?? undefined}
        onCaret={onCaret}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onDrop={(event) => {
          const files = [...event.dataTransfer.files];
          if (files.length > 0 && !isLocked) {
            event.preventDefault();
            onFiles(files);
          }
        }}
      />
      <div id={id} className="mt-4 grid gap-3">
        <Below
          text={view.words[field] ?? ""}
          coloring={coloring(field)}
          length={lengths.get(channelId)}
          whose={whose}
          onWhose={onWhose}
        />
        {refusal && (
          <p role="alert" className="text-mh-sm font-semibold text-mh-red">
            {refusal.message}
          </p>
        )}
        <Problems found={here} spot="text" />
        {isTeaser && (
          <LinkHint
            text={view.words[field] ?? ""}
            says={mainLink(typed.state, room)?.says ?? null}
            isPlain={module?.content.links === "plain"}
            isLocked={isLocked}
            onInsert={() => {
              const area = input.current;
              if (!area) return;
              const isFocused = area.ownerDocument.activeElement === area;
              const at = isFocused ? area.selectionStart : area.value.length;
              typeInto(area, withLink(area.value, at));
            }}
          />
        )}
      </div>
    </>
  );
}

/** Bold, italic and links, and what a paste means. */
function keysFor({
  isLocked,
  isShort,
  onFiles,
}: {
  isLocked: boolean;
  isShort: boolean;
  onFiles: TextPartProps["onFiles"];
}) {
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // The app has taken it, such as Ctrl+K without marked words.
    if (event.defaultPrevented) return;
    if (isLocked || isShort || event.altKey || event.shiftKey) return;
    if (!event.ctrlKey && !event.metaKey) return;
    const {
      value,
      selectionStart: from,
      selectionEnd: to,
    } = event.currentTarget;
    const make = {
      b: () => marked(value, from, to, "**"),
      i: () => marked(value, from, to, "_"),
      k: () => linked(value, from, to),
    }[event.key.toLowerCase()];
    if (!make) return;
    event.preventDefault();
    typeInto(event.currentTarget, make());
  }
  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (isLocked) return;
    const { clipboardData, currentTarget } = event;
    const { selectionStart: from, selectionEnd: to, value } = currentTarget;
    const pasted = clipboardData.getData("text/plain");
    if (!pasted && onFiles([...clipboardData.files])) {
      return event.preventDefault();
    }
    if (isShort || from === to || !isAddress(pasted)) return;
    event.preventDefault();
    typeInto(currentTarget, linked(value, from, to, pasted));
  }
  return { onKeyDown, onPaste };
}

/** How long it is, what the colors say, and whose the new words are. */
const Below = memo(function Below({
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
  const marks = useMemo(() => {
    if (!isMarked) return [];
    const now = writtenBy(authors, saved, text, me);
    const options = { approved, isMarked, authors: now };
    return marksOf(text, { ...options, over: null, hasLink: false });
  }, [text, approved, isMarked, authors, saved, me]);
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
function LinkHint({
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
function Shared({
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
            const before = view.words[own] ?? "";
            draft.write(own, "");
            say({
              text: `${name} uses ${without} now.`,
              undo: () => draft.write(own, before),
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
            draft.write(own, isShort ? renderMarkdown(body).text : body);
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
function FromTitle({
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
        <p className="max-w-[68ch] border-l-4 border-mh-pencil-line pl-4 text-mh-lg wrap-anywhere whitespace-pre-line">
          {text}
        </p>
      )}
      {!isLocked && (
        <div className="mt-4">
          <Button
            look="solid"
            onClick={() => {
              onWrite();
              draft.write(`text:${channelId}`, text || "{link}");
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
