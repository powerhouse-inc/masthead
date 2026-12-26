/** On a phone the columns lie below each other. This leads to each of them. */
import { COLUMN_NAMES, STEPS, type BoardPage } from "../../lib/board.js";
import { isCalm } from "../../lib/use-place.js";
import { StatusMark } from "../../ui/index.js";
import { columnId, statusOf } from "./BoardColumn.js";

export const BoardJump = ({
  columns,
  needed,
}: Pick<BoardPage, "columns" | "needed">) => (
  <nav aria-label="Columns" className="mh-jump">
    {STEPS.map((step) => {
      const count = columns[step].length;
      const mine = needed[step];
      const posts = `${count} ${count === 1 ? "post" : "posts"}`;
      const needs = `${mine} ${mine === 1 ? "needs" : "need"} you`;
      return (
        <button
          key={step}
          type="button"
          aria-label={[
            COLUMN_NAMES[step],
            posts,
            ...(mine > 0 ? [needs] : []),
          ].join(", ")}
          onClick={() =>
            document.getElementById(columnId(step))?.scrollIntoView({
              block: "start",
              behavior: isCalm() ? "auto" : "smooth",
            })
          }
        >
          <span aria-hidden="true">
            <StatusMark status={statusOf(step)} bare />
          </span>
          {count}
          {mine > 0 && <span className="mh-count">{mine}</span>}
        </button>
      );
    })}
  </nav>
);
