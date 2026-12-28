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
import { can } from "../../../../lib/roles.js";
import type { Destination } from "../../lib/newsroom.js";
import { useRoom } from "../../lib/use-newsroom.js";
import type { Field } from "../../lib/words.js";
import type { Advice } from "./use-advice.js";
import { Clashes } from "./Clashes.js";
import type { Draft, DraftView } from "./draft.js";
import { Formatting } from "./Formatting.js";
import { InkField, type Coloring } from "./InkField.js";
import { overFrom } from "./limits.js";
import { mainLink } from "./link.js";
import type { Caret } from "./PreviewPart.js";
import { Problems } from "./Problems.js";
import { Below, FromTitle, LinkHint, Shared } from "./TextParts.js";
import { canRewrite } from "./refused.js";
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
  const room = useRoom();
  const text =
    field === null && place ? (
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
  // Above it is the form for another one, so the refused text is only to look.
  const isRefused =
    place !== null &&
    canRewrite(view.post.state, place.channelId, room) &&
    can(room.me.role, "handleDelivery", false);
  return isRefused ? (
    <details>
      <summary className="mh-link w-fit cursor-pointer">
        The text that {room.channelName(place.channelId)} refused
      </summary>
      <div className="mt-3">{text}</div>
    </details>
  ) : (
    text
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
      {!isShort && !isLocked && <Formatting input={input} />}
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
