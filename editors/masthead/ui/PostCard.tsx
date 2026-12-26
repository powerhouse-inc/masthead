import { hrefOf } from "../lib/place.js";
import type { PostDoc } from "../lib/newsroom.js";
import type { RunItem } from "../lib/runsheet.js";
import { placeTrouble, placesOf, stuckPlaces } from "../lib/places.js";
import { isApproved, look, standing, titleOf } from "../lib/standing.js";
import { capital } from "../lib/time.js";
import { useRoom, useMinute } from "../lib/use-newsroom.js";
import { ChannelMark } from "./ChannelMark.js";

/** The signs of where a post goes. Red where a channel can't get it. */
export function PostMarks({
  post: { state },
  only,
}: {
  post: PostDoc;
  /** Some of its channels, for a teaser. */
  only?: readonly string[];
}) {
  const room = useRoom();
  const isBlack = isApproved(state, room.rules);
  const stuck = new Set(stuckPlaces(state, room));
  return (
    <span className="mh-marks">
      {placesOf(state)
        .filter(({ channelId }) => only?.includes(channelId) ?? true)
        .map(({ channelId }) => {
          const isStuck = stuck.has(channelId);
          return (
            <ChannelMark
              key={channelId}
              moduleId={room.channel(channelId)?.moduleId ?? channelId}
              name={room.channelName(channelId)}
              state={isStuck ? "trouble" : isBlack ? "on" : "off"}
              size="s"
            />
          );
        })}
    </span>
  );
}

/** A post as an object: when, what, where to, and what holds it up. */
export function PostCard({
  post,
  at,
  leaves,
}: {
  post: PostDoc;
  at: number | null;
  /** Its time has come: it goes out, or is out and leaves the line. */
  leaves?: "now" | "gone";
}) {
  const room = useRoom();
  const now = useMinute();
  const own = look(post.state, room, now);
  const { red, soon, idea } = own;
  // As black as it was while it hung there.
  const tone = leaves ? "ink" : own.tone;
  const { text, urgent } = leaves
    ? { text: leaves === "gone" ? "Out" : "Going out", urgent: false }
    : standing(post.state, room);
  return (
    <a
      className="mh-post"
      href={hrefOf("post", post.id)}
      data-tone={tone}
      data-red={red || undefined}
      data-soon={soon || undefined}
      data-idea={idea || undefined}
    >
      <small>
        {at === null ? "No slot" : capital(room.times.when(at, now))}
      </small>
      <span className="mh-hl" dir="auto">
        {titleOf(post)}
      </span>
      <span className="mh-post-foot">
        <PostMarks post={post} />
        <small data-urgent={urgent || undefined}>{text}</small>
      </span>
    </a>
  );
}

/** Teasers that follow a post that is out already. */
export function TeaserCard({ item }: { item: RunItem }) {
  const room = useRoom();
  const now = useMinute();
  const [stuck] = item.stuck;
  const trouble = item.isSure
    ? null
    : placeTrouble(item.post.state, stuck, room);
  return (
    <a
      className="mh-post"
      href={hrefOf("post", item.post.id, item.channels[0])}
      data-tone={trouble ? "held" : "ink"}
      data-red={trouble ? true : undefined}
    >
      <small>{capital(room.times.when(item.at, now))}</small>
      <span className="mh-hl" dir="auto">
        {titleOf(item.post)}
      </span>
      <span className="mh-post-foot">
        <PostMarks post={item.post} only={item.channels} />
        <small data-urgent={trouble ? true : undefined}>
          {trouble ?? (item.channels.length > 1 ? "Teasers" : "Teaser")}
        </small>
      </span>
    </a>
  );
}
