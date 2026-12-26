/** The first screen: what goes out next, what needs this person, and the gaps. */
import { useCallback, useMemo, useRef, useState } from "react";
import { holding, letGo, rowsOf, type Held } from "../../lib/held.js";
import { needsOf, othersWait, type Need } from "../../lib/needs.js";
import { hrefOf } from "../../lib/place.js";
import { useFocusKeeper } from "../../lib/use-focus-keeper.js";
import { quoted, slotOf, standing, titleOf } from "../../lib/standing.js";
import { useMinute, useReady, useRoom } from "../../lib/use-newsroom.js";
import { mayAsk } from "../../lib/verdicts.js";
import { EmptyState, LinkButton } from "../../ui/index.js";
import { ReadPanel } from "../ReadPanel.js";
import { FirstSteps } from "./FirstSteps.js";
import { Gaps } from "./Gaps.js";
import { Hero } from "./Hero.js";
import { NeedRow } from "./NeedRow.js";
import { OpenRowContext, ReadingContext } from "./open-rows.js";

export function Desk() {
  const [wanted, want] = useState<string | null>(null);
  const reading = useMemo(() => ({ wanted, want }), [wanted]);
  return (
    <ReadingContext value={reading}>
      <Hero />
      <FirstSteps />
      <div className="grid grid-cols-[minmax(0,7fr)_minmax(0,5fr)] gap-12 px-(--mh-gutter) pt-8 pb-20 mh-narrow:gap-8! mh-phone:grid-cols-1!">
        <Needs />
        <Gaps />
      </div>
    </ReadingContext>
  );
}

function Needs() {
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const needs = useMemo(() => needsOf(posts, room, now), [posts, room, now]);
  const [held, setHeld] = useState<Held<Need>>(new Map());
  const rows = rowsOf(needs, held);
  const count = needs.length;
  const headline = useRef<HTMLHeadingElement>(null);
  const part = useFocusKeeper(headline);
  return (
    <section ref={part} aria-labelledby="mh-needs">
      <h1
        ref={headline}
        id="mh-needs"
        tabIndex={-1}
        className="mh-hl text-mh-h-lg outline-none"
      >
        {count === 0
          ? "Nothing needs you"
          : `${count} ${count === 1 ? "thing needs" : "things need"} you`}
      </h1>
      {rows.length === 0 ? (
        <div className="mt-3">
          <EmptyState
            action={
              <LinkButton look="solid" href={hrefOf("new")}>
                New post
              </LinkButton>
            }
          >
            Reviews, hand-offs and missed slots show up here. Until then, there
            is room in the plan.
          </EmptyState>
        </div>
      ) : (
        <ul className="mt-3">
          {rows.map(({ row, isGone }) => (
            <KeptRow
              key={row.key}
              need={row}
              isGone={isGone}
              onHold={(isOpen) =>
                setHeld((before) =>
                  isOpen
                    ? holding(before, needs, row.key)
                    : letGo(before, row.key),
                )
              }
            />
          ))}
        </ul>
      )}
      <Waiting />
    </section>
  );
}

function KeptRow({
  need,
  isGone,
  onHold,
}: {
  need: Need;
  isGone: boolean;
  onHold: (isOpen: boolean) => void;
}) {
  const { posts } = useReady();
  // The row is only kept, and the post in it is the one of this moment.
  const post = posts.find(({ id }) => id === need.post?.id);
  const current = isGone && post ? ({ ...need, post } as Need) : need;
  return (
    <OpenRowContext value={{ isGone, hold: onHold }}>
      <NeedRow need={current} />
    </OpenRowContext>
  );
}

/** What others have to read. Nothing to do about it, but good to know. */
function Waiting() {
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const waiting = othersWait(posts, room);
  const [read, setRead] = useState<string | null>(null);
  const close = useCallback(() => setRead(null), []);
  const opened = posts.find(({ id }) => id === read);
  if (waiting.length === 0 && !opened) return null;
  return (
    <>
      <ul className="grid gap-1.5 border-t-[1.5px] border-mh-rule py-4 text-mh-ink-soft">
        {waiting.map((post) => {
          const at = slotOf(post.state);
          const { text } = standing(post.state, room);
          return (
            <li key={post.id}>
              “
              <a className="mh-link" href={hrefOf("post", post.id)}>
                {titleOf(post)}
              </a>
              ”{text.startsWith("Waits") ? ` w${text.slice(1)}` : `: ${text}`}
              {at !== null && `, slot ${room.times.when(at, now)}`}.
              {mayAsk(post.state, room) && (
                <>
                  {" "}
                  <button
                    type="button"
                    className="mh-link"
                    aria-label={`Read ${quoted(post)}`}
                    onClick={() => setRead(post.id)}
                  >
                    Read it
                  </button>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {opened && <ReadPanel post={opened} onClose={close} />}
    </>
  );
}
