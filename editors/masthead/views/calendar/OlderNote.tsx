/** While the posts of long ago aren't there yet. */
import { useReady } from "../../lib/use-newsroom.js";
import type { Older } from "../../lib/use-older.js";

export function OlderNote({ older: { isHere, why, retry } }: { older: Older }) {
  const { online } = useReady();
  return (
    <div role="status" className="text-mh-sm">
      {isHere ? null : !online ? (
        <p>The older posts come once you are online again.</p>
      ) : why === null ? (
        <p className="mh-late text-mh-ink-soft">Getting the older posts</p>
      ) : (
        <p>
          The older posts couldn’t be loaded. {why}{" "}
          <button type="button" className="mh-link" onClick={retry}>
            Try again
          </button>
        </p>
      )}
    </div>
  );
}
