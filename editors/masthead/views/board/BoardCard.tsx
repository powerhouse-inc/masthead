/** A post on the board: what, when, where to, whose, and what holds it up. */
import { memo } from "react";
import { cardOf } from "../../lib/board.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { capital } from "../../lib/time.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { Avatar, PostMarks, TileFrame } from "../../ui/index.js";

/** Drawn again only for a change of its own, however many there are. */
export const BoardCard = memo(function BoardCard({ post }: { post: PostDoc }) {
  const room = useRoom();
  const now = useMinute();
  const { at, line, lacksSlot, ...look } = cardOf(post.state, room, now);
  const { author, status } = post.state;
  const isArchived = status === "ARCHIVED";
  const when = at === null ? null : room.times.when(at, now);
  const date = when && (isArchived ? when : capital(when));
  return (
    <TileFrame post={post} look={look} size="l">
      <small data-urgent={lacksSlot || undefined}>
        {date === null
          ? isArchived
            ? "It never went out"
            : lacksSlot
              ? "Needs a slot"
              : "No slot"
          : isArchived
            ? `Out since ${date}`
            : date}
      </small>
      <span className="mh-card-foot">
        <PostMarks post={post} />
        {author && <Avatar name={room.fullName(author.id)} />}
      </span>
      {line && (
        <small data-urgent={line.urgent || undefined}>{line.text}</small>
      )}
    </TileFrame>
  );
});
