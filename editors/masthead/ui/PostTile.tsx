/** A post that can be opened and moved, for the calendar and the board. */
import type { ReactNode } from "react";
import { followingOf, type Following } from "../lib/calendar.js";
import type { PostDoc } from "../lib/newsroom.js";
import { hrefOf } from "../lib/place.js";
import { placesOf, stuckPlaces } from "../lib/places.js";
import { followingLook, planLook } from "../lib/plan-look.js";
import { slotOf, titleOf, type Look } from "../lib/standing.js";
import { joined } from "../lib/time.js";
import { useMinute, useRoom } from "../lib/use-newsroom.js";
import { Icon } from "./icons.js";
import { PostMarks } from "./PostCard.js";
import { useMovable } from "./use-movable.js";

export interface PostTileProps {
  post: PostDoc;
  /** `s` has its title and one line, for the month. */
  size?: "s" | "m";
  /** Its way in one line: the first time, and how many places come after it. */
  isShort?: boolean;
  /** The last line. Without it, how the post stands. */
  children?: ReactNode;
}

export function PostTile({
  post,
  size = "m",
  isShort = false,
  children,
}: PostTileProps) {
  const room = useRoom();
  const now = useMinute();
  const look = planLook(post.state, room, now);
  const { text, urgent } = look;
  const title = titleOf(post);
  return (
    <TileFrame
      post={post}
      look={look}
      size={size}
      hint={size === "s" ? `${title}. ${text}` : undefined}
    >
      {size === "m" && <Route post={post} isShort={isShort} />}
      {children ?? <small data-urgent={urgent || undefined}>{text}</small>}
    </TileFrame>
  );
}

/**
 * What every post has that can be opened and moved: its look, its title as a
 * link, and the button that picks it up. The rest is up to the screen.
 */
export function TileFrame({
  post,
  look: { tone, red, soon, idea },
  size,
  hint,
  children,
}: {
  post: PostDoc;
  look: Look;
  size: "s" | "m" | "l";
  hint?: string;
  children: ReactNode;
}) {
  const movable = useMovable(post.id);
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
        title={hint}
      >
        {title}
      </a>
      {children}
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
function Route({ post, isShort }: { post: PostDoc; isShort: boolean }) {
  const room = useRoom();
  const { times } = room;
  const following = followingOf(post, room, useMinute());
  const later = new Set(following.flatMap(({ channels }) => channels));
  const first = placesOf(post.state)
    .map(({ channelId }) => channelId)
    .filter((channelId) => !later.has(channelId));
  const at = slotOf(post.state);
  function clock(moment: number | null) {
    if (moment === null) return isShort ? "later" : "after the link";
    const isSameDay = at === null || times.day(moment) === times.day(at);
    const day = isSameDay ? "" : `${times.weekday(moment)} `;
    return `${day}${times.clockName(moment)}`;
  }
  if (post.state.destinations.length === 0) return null;
  const shown = isShort ? following.slice(0, 1) : following;
  return (
    <span className="mh-route" data-short={isShort || undefined}>
      {first.length > 0 && <PostMarks post={post} only={first} />}
      {shown.map(({ at: moment, channels }) => (
        <span
          key={moment}
          className="mh-route-then"
          title={moment === null ? "after the link" : undefined}
        >
          <small>{clock(moment)}</small>
          <PostMarks post={post} only={channels} />
        </span>
      ))}
      <More post={post} places={following.slice(shown.length)} clock={clock} />
    </span>
  );
}

/** The places that have no room, as a number. Red if one of them is held up. */
function More({
  post: { state },
  places,
  clock,
}: {
  post: PostDoc;
  places: readonly Following[];
  clock: (at: number | null) => string;
}) {
  const room = useRoom();
  const channels = places.flatMap((one) => one.channels);
  if (channels.length === 0) return null;
  const words = places
    .map(({ at, channels: some }) => {
      const names = joined(some.map(room.channelName));
      return `${clock(at)} ${names}`;
    })
    .join(", ");
  const held = stuckPlaces(state, room);
  return (
    <small
      className="mh-route-more"
      title={words}
      data-urgent={channels.some((id) => held.includes(id)) || undefined}
    >
      <span aria-hidden="true">+{channels.length}</span>
      <span className="sr-only">, {words}</span>
    </small>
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
