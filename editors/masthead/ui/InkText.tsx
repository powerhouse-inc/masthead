import { useMemo } from "react";
import { ink, isMarked, type Ink } from "../lib/ink.js";
import type { PostDoc } from "../lib/newsroom.js";

export interface InkTextProps {
  text: string;
  /** What is approved in its place, or null if nothing is. */
  approved: string | null;
  /** Its status and reviews say whether words are marked at all. */
  post: PostDoc;
}

/** The approved words, in quotes, for a hint and for screen readers. */
const quoted = (words: string) =>
  words.trim() ? `“${words.trim()}”` : "a line break";

/**
 * Approved words in black, new ones in blue and underlined, and those that were
 * taken out struck through in red. Where nothing is approved yet, all of it is blue and nothing
 * is underlined: there is no difference to find.
 */
export function InkText({ text, approved, post }: InkTextProps) {
  const marked = isMarked(post.state);
  const parts = useMemo(
    () => (marked ? ink(text, approved) : null),
    [marked, text, approved],
  );
  if (parts === null) return <>{text}</>;
  if (approved === null) return <span className="mh-pencil">{text}</span>;
  return (
    <span className="mh-ink">
      {parts.map((part, index) => (
        // The parts have no names of their own, and the whole text is drawn.
        <Part key={index} part={part} />
      ))}
    </span>
  );
}

function Part({ part: { text, fresh, gone } }: { part: Ink }) {
  if (fresh) {
    const words = text.trimEnd();
    const isBreak = words === "";
    return (
      <>
        <ins title={gone ? `Instead of ${quoted(gone)}` : "New"}>
          <span className="sr-only">
            {gone ? ` (new, instead of ${quoted(gone)}: ` : " (new: "}
          </span>
          {isBreak ? <span className="mh-break">¶</span> : words}
          <span className="sr-only">) </span>
        </ins>
        {text.slice(words.length)}
      </>
    );
  }
  if (!gone) return <>{text}</>;
  return (
    <>
      <del title={`Taken out: ${quoted(gone)}`}>
        <span className="sr-only"> (taken out: </span>
        {gone.trim() ? shortened(gone) : <span className="mh-break">¶</span>}
        <span className="sr-only">) </span>
      </del>
      {text}
    </>
  );
}

/** Enough to know what it was. The rest is in its title. */
const MOST = 120;
const shortened = (words: string) =>
  words.length > MOST ? `${words.slice(0, MOST).trimEnd()}… ` : words;
