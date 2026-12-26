/** A time of a day, with the slot, the posts and the teasers that have it. */
import { dayAndClock, type Spot } from "../../lib/calendar.js";
import { keyOf } from "../../lib/moving-slots.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { DropZone, FollowTile, PostTile } from "../../ui/index.js";
import { FillSlot } from "./FillSlot.js";

export function SpotView({
  spot,
  isLoaded,
  isShort,
}: {
  spot: Spot;
  /** Whether the posts of that time are there. Before, nobody knows. */
  isLoaded: boolean;
  /** For the narrow columns of the week. */
  isShort?: boolean;
}) {
  const { times } = useRoom();
  const { at, slot, isPast, posts, missed, teasers } = spot;
  const isBare = posts.length + missed.length + teasers.length === 0;
  const content = (
    <>
      {posts.map((post) => (
        <PostTile key={post.id} post={post} isShort={isShort} />
      ))}
      {missed.map((post) => (
        <PostTile key={`missed ${post.id}`} post={post} isShort={isShort} />
      ))}
      {teasers.map(({ post, channels, outBy }) => (
        <FollowTile
          key={`teasers ${post.id}`}
          post={post}
          channels={channels}
          outBy={outBy === null ? null : dayAndClock(outBy, at, times)}
        />
      ))}
      {slot && !isPast && posts.length === 0 && (
        <div className="mh-dock">
          <b>{slot.label ?? "Free slot"}</b>
          <FillSlot at={at} slot={slot} />
        </div>
      )}
      {isPast && isBare && (
        <div
          className="mh-dock"
          data-gone
          data-loading={!isLoaded || undefined}
        >
          {isLoaded ? "No post in this slot" : ""}
        </div>
      )}
    </>
  );
  return slot ? (
    <DropZone target={keyOf(at)} className="mh-spot">
      {content}
    </DropZone>
  ) : (
    <div className="mh-spot">{content}</div>
  );
}
