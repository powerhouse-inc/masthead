import { useMemo } from "react";
import { ink, isMarked, type Ink } from "../lib/ink.js";
import { newLinesOf } from "../lib/new-lines.js";
import type { PostDoc } from "../lib/newsroom.js";

export interface InkTextProps {
  /**
   * Tells the texts of a post apart. With the line it is the name of whatever
   * has to be seen before somebody can approve it: see `use-seen.ts`.
   */
  name: string;
  text: string;
  /** What is approved in its place, or null if nothing is. */
  approved: string | null;
  /** Its status and reviews say whether words are marked at all. */
  post: PostDoc;
}

/** The approved words, in quotes, for a hint and for screen readers. */
const quoted = (words: string) =>
  words.trim() ? `“${words.trim()}”` : "a line break";

interface Row extends Ink {
  /** The name of its line, if anything is new in it. */
  see?: string;
}

/** The parts of the text, each cut where a line ends. */
function rowsOf(name: string, text: string, approved: string | null): Row[] {
  const parts = ink(text, approved);
  const lines = newLinesOf(name, parts);
  let line = 0;
  return parts.flatMap(({ text: all, fresh, gone }): Row[] => {
    const own = all.split("\n");
    const start = line;
    line += own.length - 1;
    // What is gone belongs to the line of the first word after it.
    const first =
      gone.trim() === "" ? 0 : own.findIndex((row) => row.trim() !== "");
    const see = lines.get(start + Math.max(0, first))?.key;
    const before = gone === "" ? [] : [{ text: "", fresh: false, gone, see }];
    if (!fresh) return [...before, { text: all, fresh, gone: "" }];
    if (all.trim() === "") {
      return [
        ...before,
        { text: all, fresh, gone, see: lines.get(start)?.key },
      ];
    }
    return [
      ...before,
      ...own.map((row, index) => ({
        text: index < own.length - 1 ? `${row}\n` : row,
        fresh: row.trim() !== "",
        gone,
        see: lines.get(start + index)?.key,
      })),
    ];
  });
}

/**
 * Approved words in black, new ones in blue and underlined, and before them in
 * red what stood there, struck through and in full: a yes covers that as well.
 * Where nothing is approved yet, all of it is blue and nothing is underlined:
 * there is no difference to find.
 */
export function InkText({ name, text, approved, post }: InkTextProps) {
  const marked = isMarked(post.state);
  const rows = useMemo(
    () => (marked ? rowsOf(name, text, approved) : null),
    [marked, name, text, approved],
  );
  if (rows === null) return <>{text}</>;
  return (
    <span className="mh-ink">
      {rows.map((row, index) => (
        // The parts have no names of their own, and the whole text is drawn.
        <Part key={index} row={row} isFirst={approved === null} />
      ))}
    </span>
  );
}

function Part({
  row: { text, fresh, gone, see },
  isFirst,
}: {
  row: Row;
  isFirst: boolean;
}) {
  if (!fresh) {
    return (
      <>
        {gone !== "" && <Gone words={gone} see={see} />}
        {text}
      </>
    );
  }
  const words = text.trimEnd();
  const rest = text.slice(words.length);
  if (isFirst && words === "") return <>{text}</>;
  if (isFirst) {
    return (
      <>
        <span className="mh-pencil" data-see={see}>
          {words}
        </span>
        {rest}
      </>
    );
  }
  return (
    <>
      <ins data-see={see} title={gone ? `Instead of ${quoted(gone)}` : "New"}>
        <span className="sr-only"> (new: </span>
        {words === "" ? <span className="mh-break">¶</span> : words}
        <span className="sr-only">) </span>
      </ins>
      {rest}
    </>
  );
}

const Gone = ({ words, see }: { words: string; see?: string }) => (
  <>
    <del data-see={see} title={`Taken out: ${quoted(words)}`}>
      <span className="sr-only"> (taken out: </span>
      {words.trim() ? words.trim() : <span className="mh-break">¶</span>}
      <span className="sr-only">) </span>
    </del>{" "}
  </>
);
