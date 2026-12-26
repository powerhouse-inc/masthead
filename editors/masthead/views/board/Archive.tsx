/** What was put away, above the columns as long as somebody looks at it. */
import type { PostDoc } from "../../lib/newsroom.js";
import { useIsPhone } from "../../lib/use-width.js";
import { BoardCard } from "./BoardCard.js";
import { useFirst } from "./BoardColumn.js";

const FEW = 12;
const FEWER = 4;

export function Archive({
  posts,
  keep,
  isFiltered,
}: {
  posts: readonly PostDoc[];
  keep: string | null;
  isFiltered: boolean;
}) {
  const isPhone = useIsPhone();
  const { shown, showMore } = useFirst(posts, isPhone ? FEWER : FEW, keep);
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
      {showMore}
    </section>
  );
}
