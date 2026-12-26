/** A step on the way out, with the posts that stand there. */
import { memo, useId, useState, type ReactNode } from "react";
import { COLUMN_NAMES, type Step } from "../../lib/board.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { DropZone, StatusMark } from "../../ui/index.js";
import { BoardCard } from "./BoardCard.js";

/** So many more come with each press. */
const MORE = 50;

export const columnId = (step: Step) => `mh-column-${step}`;

export const statusOf = (step: Step) => (step === "OUT" ? "PUBLISHED" : step);

/** The first posts, and beyond them the one that somebody is busy with. */
export function useFirst(
  posts: readonly PostDoc[],
  limit: number,
  keep: string | null,
) {
  const [more, setMore] = useState(0);
  const shown = posts.filter(
    ({ id }, index) => index < limit + more || id === keep,
  );
  const left = posts.length - shown.length;
  const showMore = left > 0 && (
    <button
      type="button"
      className="mh-link justify-self-start text-mh-sm"
      onClick={() => setMore(more + MORE)}
    >
      {left > MORE ? `Show ${MORE} of ${left} more` : `Show ${left} more`}
    </button>
  );
  return { shown, showMore };
}

export interface BoardColumnProps {
  step: Step;
  posts: readonly PostDoc[];
  /** So many are shown at first. */
  limit: number;
  /** This one is always shown, since somebody has it in hand or in focus. */
  keep: string | null;
  /** Beside its name, such as how far it goes back. */
  note?: string;
  empty: string;
  /** Below the posts. */
  children?: ReactNode;
}

export const BoardColumn = memo(function BoardColumn({
  step,
  posts,
  limit,
  keep,
  note,
  empty,
  children,
}: BoardColumnProps) {
  const heading = useId();
  const { shown, showMore } = useFirst(posts, limit, keep);
  return (
    <DropZone
      target={step}
      id={columnId(step)}
      role="region"
      aria-labelledby={heading}
      className="mh-col"
      data-step={step}
    >
      <div className="mh-col-head">
        <h2 id={heading}>
          <StatusMark status={statusOf(step)} bare />
          <span>
            {COLUMN_NAMES[step]}
            {note && <small>{note}</small>}
          </span>
          <span className="mh-col-count">
            {posts.length}
            <span className="sr-only">
              {posts.length === 1 ? " post" : " posts"}
            </span>
          </span>
        </h2>
      </div>
      {posts.length === 0 ? (
        <p className="mh-col-empty">{empty}</p>
      ) : (
        <ul className="mh-col-cards">
          {shown.map((post) => (
            <li key={post.id}>
              <BoardCard post={post} />
            </li>
          ))}
        </ul>
      )}
      {showMore}
      {children}
    </DropZone>
  );
});
