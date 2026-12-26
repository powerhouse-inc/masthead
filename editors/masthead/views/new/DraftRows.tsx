/** What was begun before and isn't on the screen, each with its next step. */
import type { DraftItem } from "../../lib/tray.js";
import { draftSays } from "../../lib/tray-words.js";
import { useReady } from "../../lib/use-newsroom.js";
import { Button } from "../../ui/index.js";
import type { DraftDesk } from "./use-draft.js";

export function DraftRows({
  desk: { beside, openPost, retry, goOn, drop },
  onDone,
}: {
  desk: DraftDesk;
  /** After a row is gone, and with it what had the focus. */
  onDone: () => void;
}) {
  const { posts, me } = useReady();
  const row = (item: DraftItem) => {
    const { text, next, postId } = draftSays(item, posts, me.id);
    const isMaybe = item.state === "unheard";
    const and = (task: () => void) => () => {
      task();
      onDone();
    };
    return (
      <li
        key={item.draft.id}
        className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-mh-page border-[1.5px] border-mh-rule bg-mh-wash px-4 py-2.5"
      >
        <span className="min-w-0 flex-[1_1_260px] font-semibold wrap-anywhere">
          {text}
        </span>
        {next !== null && (
          <span className="flex flex-wrap gap-2">
            {next === "open" && postId !== null && (
              <Button onClick={() => openPost(item, postId)}>Open it</Button>
            )}
            {next === "retry" && (
              <Button onClick={and(() => retry(item))}>Try again</Button>
            )}
            {next === "go-on" && (
              <Button onClick={and(() => goOn(item))}>Go on with it</Button>
            )}
            <Button look="quiet" onClick={and(() => drop(item))}>
              {isMaybe ? "Start another" : "Throw it away"}
            </Button>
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
