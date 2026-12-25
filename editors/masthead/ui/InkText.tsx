import { useMemo } from "react";
import { ink, isMarked } from "../lib/ink.js";
import type { PostDoc } from "../lib/newsroom.js";

export interface InkTextProps {
  text: string;
  /** What was approved last, or null. */
  approved: string | null;
  /** Its status and reviews say whether words are colored at all. */
  post: PostDoc;
}

/** Approved words in black, new ones in blue, and a red mark where some went. */
export function InkText({ text, approved, post }: InkTextProps) {
  const marked = isMarked(post.state);
  const parts = useMemo(
    () => (marked ? ink(text, approved) : null),
    [marked, text, approved],
  );
  if (parts === null) return <>{text}</>;
  return (
    <span className="mh-ink">
      {parts.map((part, index) => (
        // The parts have no names of their own, and the whole text is drawn.
        <span
          key={index}
          data-fresh={part.fresh || undefined}
          data-cut={part.cut || undefined}
        >
          {part.text}
        </span>
      ))}
    </span>
  );
}
