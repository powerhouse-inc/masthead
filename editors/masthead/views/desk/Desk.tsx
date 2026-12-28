/** The first screen: what goes out next, what needs this person, and the gaps. */
import { useCallback, useMemo, useRef, useState } from "react";
import { holding, letGo, rowsOf, type Held } from "../../lib/held.js";
import { askSays } from "../../lib/asks.js";
import { needsSay } from "../../lib/drive-badge.js";
import { asksOf, needsOf, othersWait, type Need } from "../../lib/needs.js";
import { hrefOf } from "../../lib/place.js";
import { useFocusKeeper } from "../../lib/use-focus-keeper.js";
import { quoted, slotOf, standing, titleOf } from "../../lib/standing.js";
import { useMinute, useReady, useRoom } from "../../lib/use-newsroom.js";
import { mayAsk } from "../../lib/verdicts.js";
import { EmptyState, LinkButton } from "../../ui/index.js";
import { DeskVideos } from "../composer/ai/DeskVideos.js";
import { useUnsaved } from "../composer/drafts.js";
import { PublishingNotes } from "../PublishingNotes.js";
import { ReadPanel } from "../ReadPanel.js";
import { FirstSteps } from "./FirstSteps.js";
import { Gaps } from "./Gaps.js";
import { HeldWords } from "./HeldWords.js";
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
      <div className="px-(--mh-gutter) not-empty:pt-6">
        <PublishingNotes />
      </div>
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
  const unsaved = useUnsaved().flatMap((one) =>
    one.held === null ? [] : { ...one, held: one.held },
  );
  const count = needs.length + unsaved.length;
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
        {count === 0 ? "Nothing needs you" : needsSay(count)}
      </h1>
      {rows.length + unsaved.length === 0 ? (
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
          {unsaved.map((one) => (
            <HeldWords key={one.postId} one={one} />
          ))}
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
      <DeskVideos />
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

/** What others have to do or read. Nothing to do about it, but good to know. */
function Waiting() {
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const waiting = othersWait(posts, room);
  const asks = asksOf(posts, room, now);
  const [read, setRead] = useState<string | null>(null);
  const close = useCallback(() => setRead(null), []);
  const opened = posts.find(({ id }) => id === read);
  if (waiting.length + asks.length === 0 && !opened) return null;
  return (
    <section aria-labelledby="mh-others" className="mt-6">
      <h2 id="mh-others" className="mh-hl text-mh-h-md">
        Waits for others
      </h2>
      <ul className="mt-3 grid gap-2 border-t-[1.5px] border-mh-rule py-4 text-mh-ink-soft">
        {asks.map((need) => {
          const { title, says } = askSays(need, room, now);
          return (
            <li key={need.key}>
              “
              <a
                className="mh-link"
                href={
                  need.post
                    ? hrefOf("post", need.post.id)
                    : hrefOf("settings", "members")
                }
              >
                {title}
              </a>
              ” {says}
            </li>
          );
        })}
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
    </section>
  );
}
