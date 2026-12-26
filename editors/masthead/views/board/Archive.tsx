/** What was put away, above the columns as long as somebody looks at it. */
import type { Column } from "../../lib/board.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { useIsPhone } from "../../lib/use-width.js";
import { BoardCard } from "./BoardCard.js";
import { firstOf, ShowMore } from "./BoardColumn.js";

const FEW = 12;
const FEWER = 4;

export function Archive({
  posts,
  extra,
  keep,
  onMore,
  isFiltered,
}: {
  posts: readonly PostDoc[];
  /** So many more than at first. */
  extra: number;
  keep: string | null;
  onMore: (column: Column, count: number) => void;
  isFiltered: boolean;
}) {
  const isPhone = useIsPhone();
  const limit = (isPhone ? FEWER : FEW) + extra;
  const { shown, left } = firstOf(posts, limit, keep);
  return (
    <section aria-label="Archive" className="mh-shelf">
      {posts.length === 0 ? (
        <p className="mh-col-empty">
          {isFiltered
            ? "Nothing in the archive fits."
            : "Nothing was put away. A post that you archive goes nowhere, and you can bring it back."}
        </p>
      ) : (
        <ul className="mh-shelf-cards">
          {shown.map((post) => (
            <li key={post.id}>
              <BoardCard post={post} />
            </li>
          ))}
        </ul>
      )}
      <ShowMore left={left} column="ARCHIVED" onMore={onMore} />
    </section>
  );
}
