/** Ideas that didn't get through, each with a way to try again. */
import { ideaSays } from "../lib/tray-words.js";
import type { IdeaItem } from "../lib/tray.js";
import { Button, IconButton } from "../ui/index.js";

export function IdeaRows({
  ideas,
  onRetry,
  onDrop,
  onDone,
}: {
  ideas: readonly IdeaItem[];
  onRetry: (idea: IdeaItem) => void;
  onDrop: (idea: IdeaItem) => void;
  /** The row is gone, and with it what had the focus. */
  onDone: () => void;
}) {
  return (
    <ul role="status" className="grid gap-2">
      {ideas.map((idea) => (
        <li key={idea.id} className="flex items-start gap-2">
          <span className="min-w-0 flex-1 pt-1.5 text-mh-sm font-semibold wrap-anywhere text-mh-red">
            {ideaSays(idea)}
          </span>
          <Button
            aria-label={`Try again: ${idea.title}`}
            onClick={() => {
              onRetry(idea);
              onDone();
            }}
          >
            Try again
          </Button>
          <IconButton
            icon="close"
            label={`Throw “${idea.title}” away`}
            onClick={() => {
              onDrop(idea);
              onDone();
            }}
          />
        </li>
      ))}
    </ul>
  );
}
