/**
 * What others have changed, in the line of the status: it comes while somebody
 * is typing, and must not push the text away below their eyes.
 */
import { useEffect, useState } from "react";
import { useRoom } from "../../lib/use-newsroom.js";
import type { Field } from "../../lib/words.js";
import { Button } from "../../ui/index.js";
import type { Draft, DraftView } from "./draft.js";
import { newsSays } from "./naming.js";
import type { News } from "./news.js";
import { stepOf } from "./step.js";

/** Two who write at once don't have to be told of each other's every word. */
const QUIET = 120_000;

export function NewsLine({
  draft,
  view: { news, post },
  onShow,
}: {
  draft: Draft;
  view: DraftView;
  /** Goes to the text that somebody has changed. */
  onShow: (field: Field, by: readonly string[]) => void;
}) {
  const room = useRoom();
  const [isQuiet, setQuiet] = useState(false);
  useEffect(() => {
    if (!isQuiet) return;
    const timer = setTimeout(() => setQuiet(false), QUIET);
    return () => clearTimeout(timer);
  }, [isQuiet]);
  // Whoever is to approve it has to know of each.
  const isHidden = isQuiet && stepOf(post.state, room) !== "judge";
  if (news.length === 0 || isHidden) return null;

  const words = news.find((one) => one.what === "words");
  const seen = (some: readonly News[]) => {
    draft.read(some);
    setQuiet(true);
  };
  return (
    <span role="status" className="mh-news">
      <span className="min-w-0 wrap-anywhere">
        {newsSays(news, room, post.state)}
      </span>
      {words && (
        <Button
          look="quiet"
          onClick={() => {
            onShow(words.field, words.by);
            seen([words]);
          }}
        >
          Show me
        </Button>
      )}
      <Button look="quiet" onClick={() => seen(news)}>
        Seen
      </Button>
    </span>
  );
}
