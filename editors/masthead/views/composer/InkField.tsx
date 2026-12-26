/**
 * A field in two layers: below, the text in its colors, and above it the
 * browser's own field with invisible letters. So spelling, undo, dictation and
 * the keyboard of a phone work as everywhere.
 */
import {
  memo,
  useEffect,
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
  const [value, shift] = useField(draft, field);
  const over = useMemo(() => overIn?.(value) ?? null, [overIn, value]);
  const own = useRef<HTMLTextAreaElement>(null);
  const area = input ?? own;
  const { approved, isMarked, saved, authors, me } = coloring;
  const lines = useMemo(() => {
    const now = isMarked ? writtenBy(authors, saved, value, me) : [];
    const options = { approved, isMarked, authors: now, over, hasLink };
    return linesOf(marksOf(value, options));
  }, [value, approved, isMarked, authors, saved, me, over, hasLink]);

  const [drying, isDrying] = useDrying(value, approved, lines);

  // The field keeps its own text. It is only told of what wasn't typed in it,
  // and then the cursor stays with its words.
  useLayoutEffect(() => {
    const element = area.current;
    if (!element || element.value === value) return;
    const { value: before, selectionStart, selectionEnd } = element;
    const moved = shift?.from === before ? shift.moved : (at: number) => at;
    const isActive = element.ownerDocument.activeElement === element;
    element.value = value;
    if (isActive) {
      element.setSelectionRange(moved(selectionStart), moved(selectionEnd));
    }
  }, [area, value, shift]);

  useLayoutEffect(() => {
    if (area.current) onStart?.(area.current);
  }, [area, onStart]);

  return (
    <div
      className={`mh-ed ${className}`}
      data-boxed={isBoxed || undefined}
      data-wrong={isWrong || over !== null || undefined}
      data-locked={isLocked || undefined}
      data-short={isShort || undefined}
      lang={lang}
    >
      <div
        className="mh-mirror"
        aria-hidden="true"
        data-inking={isDrying || undefined}
      >
        {drying.map((line, index) => (
          // Lines have no names of their own, and each is compared by itself.
          <Line key={index} marks={line} whose={whose} me={me} />
        ))}
      </div>
      <textarea
        ref={area}
        rows={1}
        defaultValue={value}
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
          const before = draft.view().words[field] ?? "";
          draft.write(field, typed);
          onType?.(typed, before);
          onCaret?.(caretIn(target));
        }}
        onSelect={({ currentTarget }) => onCaret?.(caretIn(currentTarget))}
        onCompositionStart={() => draft.compose(true)}
        onCompositionEnd={() => draft.compose(false)}
        onBlur={() => {
          draft.compose(false);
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

/** So long the blue turns black, in ui/composer.css. */
const DRY = 900;

/** Right after an approval, the words that were blue once more, as they dry. */
function useDrying(
  value: string,
  approved: string | null,
  lines: readonly Mark[][],
): [readonly Mark[][], boolean] {
  const [last, setLast] = useState({ value, approved, lines });
  const [wet, setWet] = useState<typeof last | null>(null);
  if (last.approved !== approved || last.lines !== lines) {
    setLast({ value, approved, lines });
    const hasNew = (some: readonly Mark[][]) =>
      some.some((line) => line.some(({ fresh }) => fresh));
    const isApproval = last.approved !== approved && last.value === value;
    if (isApproval && hasNew(last.lines) && !hasNew(lines)) setWet(last);
  }
  useEffect(() => {
    if (!wet) return;
    const timer = setTimeout(() => setWet(null), DRY);
    return () => clearTimeout(timer);
  }, [wet]);
  return wet?.value === value ? [wet.lines, true] : [lines, false];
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
