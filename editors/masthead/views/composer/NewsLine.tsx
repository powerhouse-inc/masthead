/**
 * What others have changed, in the line of the status: it comes while somebody
 * is typing, and must not push the text away below their eyes.
 *
 * The state line is drawn from here, as both lead to a text on another tab.
 */
import { useEffect, useRef, useState } from "react";
import { useRoom } from "../../lib/use-newsroom.js";
import type { Field } from "../../lib/words.js";
import { Button } from "../../ui/index.js";
import type { Draft, DraftView } from "./draft.js";
import { newsSays } from "./naming.js";
import type { News } from "./news.js";
import { StateLine } from "./StateLine.js";
import { stepOf } from "./step.js";
import { besideWhat, bringIntoView } from "./where.js";

/** Two who write at once don't have to be told of each other's every word. */
const QUIET = 120_000;

export function NewsLine({
  draft,
  view,
  onShow,
}: {
  draft: Draft;
  view: DraftView;
  /** Goes to the text that somebody has changed. */
  onShow: (field: Field, by: readonly string[]) => void;
}) {
  const { news, post } = view;
  const room = useRoom();
  const [isQuiet, setQuiet] = useState(false);
  useEffect(() => {
    if (!isQuiet) return;
    const timer = setTimeout(() => setQuiet(false), QUIET);
    return () => clearTimeout(timer);
  }, [isQuiet]);
  // Whoever is to approve it has to know of each.
  const isHidden = isQuiet && stepOf(post.state, room) !== "judge";
  const mark = useRef<HTMLSpanElement>(null);
  const show = (field: Field, by: readonly string[] = []) => {
    onShow(besideWhat(field, post.state), by);
    bringIntoView(mark.current?.closest(".mh-app") ?? null, field);
  };
  const line = (
    <>
      <span ref={mark} hidden />
      <StateLine draft={draft} view={view} onShow={show} />
    </>
  );
  if (news.length === 0 || isHidden) return line;

  const words = news.find((one) => one.what === "words");
  const seen = (some: readonly News[]) => draft.read(some);
  return (
    <>
      {line}
      <span className="mh-news">
        {/* Not the numbers, which change with every pause of a colleague. */}
        <span role="status" className="sr-only">
          {newsSays(news, room, post.state, false)}
        </span>
        <span className="min-w-0 wrap-anywhere" aria-hidden="true">
          {newsSays(news, room, post.state)}
        </span>
        {words && (
          <Button
            look="quiet"
            onClick={() => {
              show(words.field, words.by);
              seen([words]);
            }}
          >
            Show me
          </Button>
        )}
        <Button
          look="quiet"
          onClick={() => {
            seen(news);
            setQuiet(true);
          }}
        >
          Seen
        </Button>
      </span>
    </>
  );
}
