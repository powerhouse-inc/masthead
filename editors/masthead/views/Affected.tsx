/** Which posts a change is about, and what becomes of each. */
import { useState } from "react";
import type { MoveLine } from "../lib/slot-moves.js";
import type { Line } from "../lib/consequences.js";
import { hrefOf } from "../lib/place.js";
import { titleOf } from "../lib/standing.js";
import { capital } from "../lib/time.js";
import { useMinute, useRoom } from "../lib/use-newsroom.js";
import { Button } from "../ui/index.js";

/** So many are read before somebody decides. */
const FIRST = 5;

export function Affected({
  lines,
}: {
  lines: readonly (Line & Partial<MoveLine>)[];
}) {
  const { times } = useRoom();
  const now = useMinute();
  const [showsAll, setShowsAll] = useState(false);
  const shown = showsAll ? lines : lines.slice(0, FIRST);
  const rest = lines.length - shown.length;
  if (lines.length === 0) return null;
  return (
    <div>
      <ul
        className={`border-b-[1.5px] border-mh-rule ${showsAll ? "max-h-[46vh] overflow-y-auto overscroll-contain" : ""}`}
        tabIndex={showsAll ? 0 : undefined}
        aria-label={showsAll ? "All of these posts" : undefined}
      >
        {shown.map(({ post, at, to, text }) => (
          <li
            key={post.id}
            className="grid grid-cols-[108px_minmax(0,1fr)] gap-x-3 border-t-[1.5px] border-mh-rule py-2.5"
          >
            <span className="text-mh-sm text-mh-ink-soft">
              {at !== null
                ? capital(times.when(at, now))
                : post.state.status === "PUBLISHING"
                  ? "On its way"
                  : "No time yet"}
              {at !== null && to != null && (
                <b className="block font-semibold text-mh-ink">
                  <span aria-hidden="true">→ </span>
                  <span className="sr-only">moves to </span>
                  {times.day(to) === times.day(at)
                    ? times.clock(to)
                    : capital(times.when(to, now))}
                </b>
              )}
            </span>
            <span className="min-w-0">
              <a
                className="mh-hl block text-mh-h-sm wrap-anywhere underline-offset-3 hover:underline"
                href={hrefOf("post", post.id)}
              >
                {titleOf(post)}
              </a>
              <span className="text-mh-sm">{text}</span>
            </span>
          </li>
        ))}
      </ul>
      {rest > 0 && (
        <Button look="quiet" onClick={() => setShowsAll(true)}>
          Show {rest} more
        </Button>
      )}
    </div>
  );
}

/** `1 post`, `3 posts`. */
export const postCount = (count: number): string =>
  count === 1 ? "1 post" : `${count} posts`;
