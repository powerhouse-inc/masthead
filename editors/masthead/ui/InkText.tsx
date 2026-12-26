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
 * Approved words in black, new ones in blue and underlined, and before them in
 * red what stood there, struck through and in full: a yes covers that as well.
 * Where nothing is approved yet, all of it is blue and nothing is underlined:
 * there is no difference to find.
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
  const out = gone !== "" && <Gone words={gone} />;
  if (!fresh) {
    return (
      <>
        {out}
        {text}
      </>
    );
  }
  const words = text.trimEnd();
  return (
    <>
      {out}
      <ins title={gone ? `Instead of ${quoted(gone)}` : "New"}>
        <span className="sr-only"> (new: </span>
        {words === "" ? <span className="mh-break">¶</span> : words}
        <span className="sr-only">) </span>
      </ins>
      {text.slice(words.length)}
    </>
  );
}

const Gone = ({ words }: { words: string }) => (
  <>
    <del title={`Taken out: ${quoted(words)}`}>
      <span className="sr-only"> (taken out: </span>
      {words.trim() ? words.trim() : <span className="mh-break">¶</span>}
      <span className="sr-only">) </span>
    </del>{" "}
  </>
);
