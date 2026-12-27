/** A step on the way out, with the posts that stand there. */
import { memo, useId, type ReactNode } from "react";
import { COLUMN_NAMES, type Column, type Step } from "../../lib/board.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { DropZone, StatusMark, useTarget } from "../../ui/index.js";
import { BoardCard } from "./BoardCard.js";

export const columnId = (step: Step) => `mh-column-${step}`;

export const statusOf = (column: Column) =>
  column === "OUT" ? "PUBLISHED" : column;

/** So many more come with each press. */
const MORE = 50;

/** How many more somebody has asked for, by column. */
export type Extra = Partial<Record<Column, number>>;

/** The first posts, and beyond them the one that somebody is busy with. */
export function firstOf(
  posts: readonly PostDoc[],
  limit: number,
  keep: string | null,
): { shown: PostDoc[]; left: number } {
  const shown = posts.filter(({ id }, index) => index < limit || id === keep);
  return { shown, left: posts.length - shown.length };
}

export const ShowMore = ({
  left,
  column,
  onMore,
}: {
  left: number;
  column: Column;
  onMore: (column: Column, count: number) => void;
}) =>
  left > 0 && (
    <button
      type="button"
      className="mh-link justify-self-start text-mh-sm"
      onClick={() => onMore(column, MORE)}
    >
      {left > MORE ? `Show ${MORE} of ${left} more` : `Show ${left} more`}
    </button>
  );

/** While a post is moved: what a drop does here, or why it isn't possible. */
function ColumnSays({ step }: { step: Step }) {
  const target = useTarget(step);
  if (!target || target.isHome) return null;
  const { why, verb, says } = target;
  return (
    // The bar tells screen readers, one column after the other.
    <div aria-hidden="true" className="mh-col-says">
      <p>
        {why ?? (
          <>
            <b>{verb}</b> {says}
          </>
        )}
      </p>
    </div>
  );
}

export interface BoardColumnProps {
  step: Step;
  posts: readonly PostDoc[];
  /** So many are shown at first. */
  limit: number;
  /** This one is always shown, since somebody has it in hand or in focus. */
  keep: string | null;
  onMore: (column: Column, count: number) => void;
  /** Beside its name, such as how far it goes back. */
  note?: string;
  empty: string;
  /** A pale card, as long as there are no posts at all. */
  example?: ReactNode;
  /** Below the posts. */
  children?: ReactNode;
}

export const BoardColumn = memo(function BoardColumn({
  step,
  posts,
  limit,
  keep,
  onMore,
  note,
  empty,
  example,
  children,
}: BoardColumnProps) {
  const heading = useId();
  const { shown, left } = firstOf(posts, limit, keep);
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
          <span aria-hidden="true">
            <StatusMark status={statusOf(step)} bare />
          </span>
          <span>
            {COLUMN_NAMES[step]}
            {note && (
              <>
                {" "}
                <small>{note}</small>
              </>
            )}
          </span>
          <span className="mh-col-count">
            {posts.length}
            <span className="sr-only">
              {posts.length === 1 ? " post" : " posts"}
            </span>
          </span>
        </h2>
      </div>
      <ColumnSays step={step} />
      {posts.length === 0 ? (
        <>
          <p className="mh-col-empty">{empty}</p>
          {example}
        </>
      ) : (
        <ul className="mh-col-cards">
          {shown.map((post) => (
            <li key={post.id}>
              <BoardCard post={post} />
            </li>
          ))}
        </ul>
      )}
      <div className="mh-col-foot">
        <ShowMore left={left} column={step} onMore={onMore} />
        {children}
      </div>
    </DropZone>
  );
});
