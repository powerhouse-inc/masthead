/** A post that can be opened and moved, for the calendar and the board. */
import type { ReactNode } from "react";
import { followingOf } from "../lib/calendar.js";
import type { PostDoc } from "../lib/newsroom.js";
import { hrefOf } from "../lib/place.js";
import { placesOf } from "../lib/places.js";
import { followingLook, planLook } from "../lib/plan-look.js";
import { slotOf, titleOf } from "../lib/standing.js";
import { useMinute, useRoom } from "../lib/use-newsroom.js";
import { Icon } from "./icons.js";
import { PostMarks } from "./PostCard.js";
import { useMovable } from "./use-movable.js";

export interface PostTileProps {
  post: PostDoc;
  /** `s` has its title and one line, for the month. */
  size?: "s" | "m";
  /** The last line. Without it, how the post stands. */
  children?: ReactNode;
}

export function PostTile({ post, size = "m", children }: PostTileProps) {
  const room = useRoom();
  const now = useMinute();
  const movable = useMovable(post.id);
  const { tone, red, soon, idea, text, urgent } = planLook(
    post.state,
    room,
    now,
  );
  const title = titleOf(post);
  return (
    <div
      {...movable.props}
      className="mh-post mh-tile"
      data-size={size}
      data-tone={tone}
      data-red={red || undefined}
      data-soon={soon || undefined}
      data-idea={idea || undefined}
      data-movable-now={movable.why === null || undefined}
      data-held={movable.isHeld || undefined}
      data-landing={movable.isLanding || undefined}
      data-landed={movable.isLanded || undefined}
    >
      <a
        className="mh-hl mh-tile-link"
        dir="auto"
        href={hrefOf("post", post.id)}
        draggable={false}
        title={size === "s" ? `${title}. ${text}` : undefined}
      >
        {title}
      </a>
      {size === "m" && <Route post={post} />}
      {children ?? <small data-urgent={urgent || undefined}>{text}</small>}
      {(movable.why === null || movable.isPaused) && (
        <button
          type="button"
          data-stays
          className="mh-tile-move"
          aria-label={`Move “${title}”`}
          aria-pressed={movable.isHeld}
          aria-disabled={movable.isPaused || undefined}
          title={movable.why ?? "Move it (M)"}
          onClick={movable.pick}
        >
          <Icon name="move" />
        </button>
      )}
    </div>
  );
}

/** Where it goes, and when the places that follow get it. */
function Route({ post }: { post: PostDoc }) {
  const room = useRoom();
  const { times } = room;
  const following = followingOf(post, room, useMinute());
  const later = new Set(following.flatMap(({ channels }) => channels));
  const first = placesOf(post.state)
    .map(({ channelId }) => channelId)
    .filter((channelId) => !later.has(channelId));
  const at = slotOf(post.state);
  const clock = (moment: number) =>
    at !== null && times.day(moment) !== times.day(at)
      ? `${times.weekday(moment)} ${times.clock(moment)}`
      : times.clock(moment);
  if (post.state.destinations.length === 0) return null;
  return (
    <span className="mh-route">
      {first.length > 0 && <PostMarks post={post} only={first} />}
      {following.map(({ at: moment, channels }) => (
        <span key={moment} className="mh-route-then">
          <small>{moment === null ? "after the link" : clock(moment)}</small>
          <PostMarks post={post} only={channels} />
        </span>
      ))}
    </span>
  );
}

const STAGES = { coming: "", sending: ", going out", out: ", out" };

/** Teasers on another day than their main post, which they follow. */
export function FollowTile({
  post,
  channels,
  size = "m",
  clock,
}: {
  post: PostDoc;
  channels: readonly string[];
  size?: "s" | "m";
  /** Its time, where nothing beside it says so. */
  clock?: string;
}) {
  const room = useRoom();
  const { tone, stage, trouble } = followingLook(post.state, channels, room);
  const what = channels.length > 1 ? "Teasers" : "Teaser";
  return (
    <a
      className="mh-post mh-tile mh-tile-follows"
      data-size={size}
      data-tone={tone}
      data-red={trouble ? true : undefined}
      href={hrefOf("post", post.id, channels[0])}
      draggable={false}
      title={`${what} of “${titleOf(post)}”`}
    >
      {size === "m" && <PostMarks post={post} only={channels} />}
      <span className="mh-hl" dir="auto">
        {titleOf(post)}
      </span>
      <small data-urgent={trouble ? true : undefined}>
        {clock && `${clock} `}
        {trouble ?? `${what}${STAGES[stage]}`}
      </small>
    </a>
  );
}
