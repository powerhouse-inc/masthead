/** On a phone the columns lie below each other. This leads to each of them. */
import { COLUMN_NAMES, STEPS, type BoardPage } from "../../lib/board.js";
import { isCalm } from "../../lib/use-place.js";
import { StatusMark } from "../../ui/index.js";
import { columnId, statusOf } from "./BoardColumn.js";

export const BoardJump = ({ columns }: Pick<BoardPage, "columns">) => (
  <nav aria-label="Columns" className="mh-jump">
    {STEPS.map((step) => {
      const count = columns[step].length;
      return (
        <button
          key={step}
          type="button"
          aria-label={`${COLUMN_NAMES[step]}, ${count} ${count === 1 ? "post" : "posts"}`}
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
        </button>
      );
    })}
  </nav>
);
