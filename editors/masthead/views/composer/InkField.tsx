/**
 * A field in two layers: below, the text in its colors, and above it the
 * browser's own field with invisible letters. So spelling, undo, dictation and
 * the keyboard of a phone work as everywhere.
 */
import {
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { writtenBy, type Stretch } from "../../lib/authors.js";
import type { Field } from "../../lib/words.js";
import type { Draft } from "./draft.js";
import { useField } from "./drafts.js";
import { movedBetween } from "./merge.js";
import { isSameLine, linesOf, marksOf, type Mark } from "./marks.js";

/** What the colors of a text are made from. */
export interface Coloring {
  /** Null if nothing is approved in its place. */
  approved: string | null;
  isMarked: boolean;
  /** The text as the server has it, and whose words it has. */
  saved: string;
  authors: readonly Stretch[];
  me: string;
  /** It has just been approved, and what was blue turns black. */
  isDrying: boolean;
}

export interface InkFieldProps {
  draft: Draft;
  field: Field;
  coloring: Coloring;
  label: string;
  placeholder?: string;
  /** Nobody can type in it, but it can be read and copied. */
  isLocked: boolean;
  /** One line: Enter leaves it. */
  isLine?: boolean;
  isBoxed?: boolean;
  isWrong?: boolean;
  /** Where a text gets too long for its place. */
  overIn?: (text: string) => number | null;
  hasLink?: boolean;
  /** Ctrl+K makes a link of the marked words, instead of opening the palette. */
  hasKeys?: boolean;
  isShort?: boolean;
  /** Whose new words are to stand out. */
  whose?: string | null;
  describedBy?: string;
  className?: string;
  spellCheck?: boolean;
  lang?: string;
  input?: RefObject<HTMLTextAreaElement | null>;
  /** Called with the field once it is there. */
  onStart?: (area: HTMLTextAreaElement) => void;
  onType?: (text: string, before: string) => void;
  onEnter?: () => void;
  onCaret?: (caret: { before: string; length: number }) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste?: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  onDrop?: (event: DragEvent<HTMLTextAreaElement>) => void;
}

/**
 * Tells the field of what wasn't typed in it, and leaves the cursor with its
 * words. Ends in the text that the field has now.
 */
function tell(
  element: HTMLTextAreaElement,
  draft: Draft,
  field: Field,
  told: string,
): string {
  const { value: before, selectionStart, selectionEnd } = element;
  // Some browsers say the last letters after the end of a composition.
  draft.write(field, before, told);
  const text = draft.view().words[field] ?? "";
  if (before === text) return text;
  const moved = movedBetween(before, text);
  const isActive = element.ownerDocument.activeElement === element;
  element.value = text;
  if (isActive) {
    element.setSelectionRange(moved(selectionStart), moved(selectionEnd));
  }
  return text;
}

export function InkField({
  draft,
  field,
  coloring,
  label,
  placeholder,
  isLocked,
  isLine = false,
  isBoxed = false,
  isWrong = false,
  overIn,
  hasLink = false,
  hasKeys = false,
  isShort = false,
  whose = null,
  describedBy,
  className = "",
  spellCheck,
  lang,
  input,
  onStart,
  onType,
  onEnter,
  onCaret,
  onKeyDown,
  onPaste,
  onDrop,
}: InkFieldProps) {
  const value = useField(draft, field);
  const over = useMemo(() => overIn?.(value) ?? null, [overIn, value]);
  const own = useRef<HTMLTextAreaElement>(null);
  const area = input ?? own;
  const { approved, isMarked, saved, authors, me } = coloring;
  const lines = useMemo(() => {
    const now = isMarked ? writtenBy(authors, saved, value, me) : [];
    const options = { approved, isMarked, authors: now, over, hasLink };
    return linesOf(marksOf(value, options));
  }, [value, approved, isMarked, authors, saved, me, over, hasLink]);

  // The field keeps its own text, and `told` is what it had before the next
  // key. While letters are put together, it hears of nothing.
  const told = useRef(value);
  /** React would change the field's text along with this. */
  const [first] = useState(value);
  const isComposing = useRef(false);
  const listen = () => {
    const element = area.current;
    if (!element || isComposing.current) return;
    told.current = tell(element, draft, field, told.current);
  };
  useLayoutEffect(listen);

  useLayoutEffect(() => {
    if (area.current) onStart?.(area.current);
  }, [area, onStart]);

  const compose = (isOn: boolean) => {
    isComposing.current = isOn;
    draft.compose(isOn);
    if (!isOn) queueMicrotask(listen);
  };

  return (
    <div
      className={`mh-ed ${className}`}
      data-boxed={isBoxed || undefined}
      data-wrong={isWrong || over !== null || undefined}
      data-locked={isLocked || undefined}
      data-short={isShort || undefined}
      data-field={field}
      lang={lang}
    >
      <div
        className="mh-mirror"
        aria-hidden="true"
        data-inking={coloring.isDrying || undefined}
      >
        {lines.map((line, index) => (
          // Lines have no names of their own, and each is compared by itself.
          <Line key={index} marks={line} whose={whose} me={me} />
        ))}
      </div>
      <textarea
        ref={area}
        rows={1}
        defaultValue={first}
        aria-label={label}
        aria-describedby={describedBy}
        aria-invalid={isWrong || undefined}
        placeholder={placeholder}
        readOnly={isLocked}
        spellCheck={spellCheck}
        data-links={hasKeys || undefined}
        onChange={({ target }) => {
          const typed = isLine
            ? target.value.replace(/\n+/g, " ")
            : target.value;
          if (typed !== target.value) {
            const at = target.selectionStart;
            target.value = typed;
            target.setSelectionRange(at, at);
          }
          const before = told.current;
          told.current = typed;
          draft.write(field, typed, before);
          onType?.(typed, before);
          listen();
          onCaret?.(caretIn(target));
        }}
        onSelect={({ currentTarget }) => onCaret?.(caretIn(currentTarget))}
        onCompositionStart={() => compose(true)}
        onCompositionEnd={() => compose(false)}
        onBlur={() => {
          compose(false);
          void draft.flush();
        }}
        onKeyDown={(event) => {
          if (
            isLine &&
            event.key === "Enter" &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            onEnter?.();
          }
          onKeyDown?.(event);
        }}
        onPaste={onPaste}
        onDrop={onDrop}
      />
    </div>
  );
}

const caretIn = ({ value, selectionStart }: HTMLTextAreaElement) => ({
  before: value.slice(0, selectionStart),
  length: value.length,
});

const Line = memo(
  function Line({
    marks,
    whose,
    me,
  }: {
    marks: readonly Mark[];
    whose: string | null;
    me: string;
  }) {
    return (
      <div>
        {marks.map((mark, index) => (
          <Part key={index} mark={mark} whose={whose} me={me} />
        ))}
      </div>
    );
  },
  (one, other) =>
    one.whose === other.whose &&
    one.me === other.me &&
    isSameLine(one.marks, other.marks),
);

function Part({
  mark: { text, fresh, by, cut, over, link },
  whose,
  me,
}: {
  mark: Mark;
  whose: string | null;
  me: string;
}) {
  const names = [
    fresh && "mh-new",
    cut && "mh-cut",
    over && "mh-over",
    link && "mh-ph",
  ].filter(Boolean);
  if (names.length === 0) return text;
  return (
    <span
      className={names.join(" ")}
      data-other={(fresh && by !== null && by !== me) || undefined}
      data-shown={(fresh && by !== null && by === whose) || undefined}
    >
      {text}
    </span>
  );
}
