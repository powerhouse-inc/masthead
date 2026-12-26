/** The text of the open place, with its keys, its length and what is wrong. */
import {
  useId,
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
import { limitOf, overFrom } from "./limits.js";
import { mainLink } from "./link.js";
import { marksOf, newWordsBy } from "./marks.js";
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
  onCaret: (at: number) => void;
  /** Takes the files, or false if they are none that a post can have. */
  onFiles: (files: readonly File[]) => boolean;
  input: RefObject<HTMLTextAreaElement | null>;
}

export function TextPart(props: TextPartProps) {
  const { place, view } = props;
  const field = place ? fieldOf(place, view.words) : "body";
  return field === null && place ? (
    <FromTitle {...props} place={place} />
  ) : (
    <Editor {...props} field={field ?? "body"} />
  );
}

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
}: TextPartProps & { field: Field }) {
  const room = useRoom();
  const id = useId();
  const value = view.words[field] ?? "";
  const colors = coloring(field);
  const { typed, lengths, here } = advice;
  const channelId = place?.channelId ?? "";
  const module = place ? room.moduleOf(channelId) : undefined;
  const isShort = module?.content.shape === "short";
  const isTeaser = place?.role === "TEASER";

  // Marked where it is too long, if what is typed is what is counted.
  const isCounted = module && (field !== "body" || !isShort);
  const settings = room.channel(channelId)?.settings ?? [];
  const hasMedia = module
    ? place !== null &&
      typed.state.destinations.some((one) => one.channelId === channelId) &&
      compose(typed.state, channelId, module).media !== null
    : false;
  const max = isCounted ? limitOf(module, settings, hasMedia) : null;
  const over =
    max !== null && module && module.content.counts !== "markdown"
      ? overFrom(value, max, module.content.count)
      : null;

  const { authors, saved, approved, isMarked, me } = colors;
  const marks = isMarked
    ? marksOf(value, {
        approved,
        isMarked,
        authors: writtenBy(authors, saved, value, me),
        over: null,
        hasLink: false,
      })
    : [];
  const hasNew = marks.some(({ fresh, text }) => fresh && text.trim() !== "");
  const hasApproved = marks.some((one) => !one.fresh && one.text.trim() !== "");

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // The app has taken it, such as Ctrl+K without marked words.
    if (event.defaultPrevented) return;
    if (isLocked || isShort || event.altKey || event.shiftKey) return;
    if (!event.ctrlKey && !event.metaKey) return;
    const {
      value: text,
      selectionStart: from,
      selectionEnd: to,
    } = event.currentTarget;
    const make = {
      b: () => marked(text, from, to, "**"),
      i: () => marked(text, from, to, "_"),
      k: () => linked(text, from, to),
    }[event.key.toLowerCase()];
    if (!make) return;
    event.preventDefault();
    typeInto(event.currentTarget, make());
  }
  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (isLocked) return;
    const { clipboardData, currentTarget } = event;
    const {
      selectionStart: from,
      selectionEnd: to,
      value: text,
    } = currentTarget;
    const pasted = clipboardData.getData("text/plain");
    if (!pasted && onFiles([...clipboardData.files])) {
      return event.preventDefault();
    }
    if (isShort || from === to || !isAddress(pasted)) return;
    event.preventDefault();
    typeInto(currentTarget, linked(text, from, to, pasted));
  }

  const name = place ? room.channelName(channelId) : "";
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
        draft={draft}
        field={field}
        value={value}
        shift={view.shifts.get(field)}
        coloring={colors}
        label={field === "body" ? "Text" : `Text for ${name}`}
        placeholder={
          field === "body" ? "Start writing" : `What should ${name} say?`
        }
        isLocked={isLocked}
        className="mh-cx-body"
        isShort={field !== "body"}
        isWrong={over !== null || view.refused.has(field)}
        over={over}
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
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-mh-sm">
          <Counter length={lengths.get(channelId)} />
          {isMarked && <InkKey hasNew={hasNew} hasApproved={hasApproved} />}
          <Writers writers={newWordsBy(marks)} whose={whose} onShow={onWhose} />
        </div>
        {view.refused.has(field) && (
          <p role="alert" className="text-mh-sm font-semibold text-mh-red">
            {view.refused.get(field)?.message}
          </p>
        )}
        <Problems found={here} spot="text" />
        {isTeaser && (
          <LinkHint
            text={value}
            says={mainLink(typed.state, room)?.says ?? null}
            isPlain={module?.content.links === "plain"}
            isLocked={isLocked}
            onInsert={() => {
              const area = input.current;
              if (!area) return;
              const isFocused = area.ownerDocument.activeElement === area;
              const at = isFocused ? area.selectionStart : value.length;
              typeInto(area, withLink(area.value, at));
            }}
          />
        )}
      </div>
    </>
  );
}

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
  input,
}: TextPartProps & { place: Destination }) {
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
              draft.write(`text:${channelId}`, text || "{link}");
              // Once the field is there.
              requestAnimationFrame(() => {
                input.current?.focus();
                input.current?.setSelectionRange(0, 0);
              });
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
