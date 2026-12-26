/** What was begun before and isn't on the screen, each with its next steps. */
import type { DraftItem } from "../../lib/tray.js";
import { draftSays } from "../../lib/tray-words.js";
import { useMinute, useReady, useRoom } from "../../lib/use-newsroom.js";
import { Button } from "../../ui/index.js";
import type { DraftDesk } from "./use-draft.js";

/** What only closes a row looks quieter than what goes on. */
const QUIET = ["another", "throw", "hide"];

export function DraftRows({
  desk: { beside, press, mayStartAnother },
  onDone,
}: {
  desk: DraftDesk;
  /** The button may be gone, and with it the focus. */
  onDone: () => void;
}) {
  const { posts } = useReady();
  const view = { posts, room: useRoom(), now: useMinute(), mayStartAnother };
  const row = (item: DraftItem) => {
    const { text, buttons } = draftSays(item, view);
    return (
      <li
        key={item.draft.id}
        className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-mh-page border-[1.5px] border-mh-rule bg-mh-wash px-4 py-2.5"
      >
        <span className="min-w-0 flex-[1_1_260px] font-semibold wrap-anywhere">
          {text}
        </span>
        {buttons.length > 0 && (
          <span className="flex flex-wrap gap-x-1 gap-y-2">
            {buttons.map(({ does, label }) => (
              <Button
                key={does}
                look={QUIET.includes(does) ? "quiet" : "line"}
                onClick={() => {
                  press(item, does);
                  if (does !== "open") onDone();
                }}
              >
                {label}
              </Button>
            ))}
          </span>
        )}
      </li>
    );
  };
  return (
    <ul role="status" className="grid gap-2 not-empty:mb-6">
      {beside.map(row)}
    </ul>
  );
}
