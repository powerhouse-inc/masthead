/** The posts without a slot, to be put on one. Also a place to drop posts on. */
import { useState } from "react";
import { can } from "../../../../lib/roles.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import { NO_SLOT } from "../../lib/moving-slots.js";
import { useLetters } from "../../lib/use-letters.js";
import { useReady, useRoom } from "../../lib/use-newsroom.js";
import { useIsPhone } from "../../lib/use-width.js";
import { DropZone, LinkButton, PostTile } from "../../ui/index.js";
import { SPARE } from "./CalendarHead.js";

/** So many are listed at first. Those that could go out soonest come first. */
const FEW = 12;

function useHint(count: number): string {
  const { posts, online } = useReady();
  const { me } = useRoom();
  const hasLetters = useLetters();
  const isPhone = useIsPhone();
  if (posts.length === 0) return "There are no posts yet. Write the first one.";
  if (count === 0) return "None. Every post has one.";
  if (!can(me.role, "schedule", false)) return "An editor gives them a slot.";
  if (!online) return "You are offline. You can move posts once you are back.";
  if (isPhone) return "Tap the arrows on a post, then a slot.";
  return hasLetters
    ? "Drag a post onto a slot, or press M on it."
    : "Drag a post onto a slot, or press the arrows on it.";
}

export function Spare({ posts }: { posts: readonly PostDoc[] }) {
  const { posts: all } = useReady();
  const [showsAll, setShowsAll] = useState(false);
  const listed = showsAll ? posts : posts.slice(0, FEW);
  const hint = useHint(posts.length);
  return (
    <aside id={SPARE} aria-labelledby={`${SPARE}-title`} className="mh-spare">
      <DropZone target={NO_SLOT} className="mh-spare-zone">
        <div className="mh-spare-head">
          <h2 id={`${SPARE}-title`} className="font-semibold">
            No slot yet
          </h2>
          <p className="text-mh-sm text-mh-ink-soft">{hint}</p>
        </div>
        {all.length === 0 && (
          <LinkButton href={hrefOf("new")}>New post</LinkButton>
        )}
        {listed.map((post) => (
          <PostTile key={post.id} post={post} />
        ))}
        {posts.length > FEW && (
          <button
            type="button"
            className="mh-link justify-self-start text-mh-sm"
            aria-expanded={showsAll}
            onClick={() => setShowsAll(!showsAll)}
          >
            {showsAll ? "Show fewer" : `Show ${posts.length - FEW} more`}
          </button>
        )}
      </DropZone>
    </aside>
  );
}
