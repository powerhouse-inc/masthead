/** The first screen: what goes out next, what needs this person, and the gaps. */
import { useMemo, useRef } from "react";
import { needsOf, othersWait } from "../../lib/needs.js";
import { hrefOf } from "../../lib/place.js";
import { useFocusKeeper } from "../../lib/use-focus-keeper.js";
import { slotOf, standing, titleOf } from "../../lib/standing.js";
import { useMinute, useReady, useRoom } from "../../lib/use-newsroom.js";
import { EmptyState, LinkButton } from "../../ui/index.js";
import { Gaps } from "./Gaps.js";
import { Hero } from "./Hero.js";
import { NeedRow } from "./NeedRow.js";

export const Desk = () => (
  <>
    <Hero />
    <div className="grid grid-cols-[minmax(0,7fr)_minmax(0,5fr)] gap-12 px-(--mh-gutter) pt-8 pb-20 mh-narrow:gap-8! mh-phone:grid-cols-1!">
      <Needs />
      <Gaps />
    </div>
  </>
);

function Needs() {
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const needs = useMemo(() => needsOf(posts, room, now), [posts, room, now]);
  const count = needs.length;
  const headline = useRef<HTMLHeadingElement>(null);
  const watch = useFocusKeeper(headline);
  return (
    <section aria-labelledby="mh-needs" {...watch}>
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
      {count === 0 ? (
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
          {needs.map((need) => (
            <NeedRow key={need.key} need={need} />
          ))}
        </ul>
      )}
      <Waiting />
    </section>
  );
}

/** What others have to read. Nothing to do about it, but good to know. */
function Waiting() {
  const { posts } = useReady();
  const room = useRoom();
  const now = useMinute();
  const waiting = othersWait(posts, room);
  if (waiting.length === 0) return null;
  return (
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
            ” {text.replace(/^[NW]/, (letter) => letter.toLowerCase())}
            {at !== null && `, slot ${room.times.when(at, now)}`}.
          </li>
        );
      })}
    </ul>
  );
}
