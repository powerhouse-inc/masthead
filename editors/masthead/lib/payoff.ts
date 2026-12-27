/**
 * The moment at which a post is out. The band holds for it, once for each post,
 * and only for somebody who is there to see it.
 */
import type { PostDoc, PostState } from "./newsroom.js";
import { liveLink } from "./page-address.js";
import { inSentence, whyHeld } from "./places.js";
import type { Room } from "./room.js";
import { followersOf } from "./route.js";

/** So long the band holds. */
export const HOLD = 6000;
/** What went out longer ago is no news any more. */
const FRESH = 30_000;

export interface Out {
  channelId: string;
  /** Since when. */
  at: number;
  /** Where it can be seen, if the place has told. */
  url: string | null;
}

/**
 * Where a post is out: in its main place, or without one in the first that has
 * it. Null as long as it isn't. Its teasers may still be to come.
 */
export function outOf(state: PostState): Out | null {
  const main = state.destinations.find(({ role }) => role === "MAIN");
  const [first] = state.deliveries
    .filter(
      ({ channelId, status }) =>
        status === "SENT" &&
        (main === undefined || channelId === main.channelId),
    )
    .toSorted((one, other) => Date.parse(one.at) - Date.parse(other.at));
  if ((first as typeof first | undefined) === undefined) return null;
  const { channelId, at } = first;
  return { channelId, at: Date.parse(at), url: liveLink(state, first) };
}

export interface Watch {
  /** The posts that are out, and that nobody has to be told of any more. */
  known: ReadonlySet<string>;
  /** Those that the band holds for, in order, each until its own time. */
  shown: readonly { id: string; until: number }[];
}

/**
 * Takes in the posts as they are now. `isThere`: somebody can see the page. Gives
 * the same object if nothing has gone out since.
 */
export function watchOut(
  before: Watch | null,
  posts: readonly PostDoc[],
  now: number,
  isThere: boolean,
): Watch {
  const news = posts.flatMap(({ id, state }) => {
    if (state.deliveries.length === 0 || before?.known.has(id)) return [];
    const out = outOf(state);
    return out ? [{ id, at: out.at }] : [];
  });
  if (before !== null && news.length === 0) return before;
  const known = new Set([
    ...(before?.known ?? []),
    ...news.map(({ id }) => id),
  ]);
  const shown = (before?.shown ?? []).filter(({ until }) => until > now);
  if (before !== null && isThere) {
    for (const { id, at } of news) {
      if (now - at > FRESH) continue;
      const from = Math.max(now, shown.at(-1)?.until ?? now);
      shown.push({ id, until: from + HOLD });
    }
  }
  return { known, shown };
}

export interface Payoff {
  post: PostDoc;
  out: Out;
  /** Since when the band holds for it. */
  since: number;
}

/** The post that the band holds for at this moment, or null. */
export function shownIn(
  { shown }: Watch,
  posts: readonly PostDoc[],
  now: number,
): Payoff | null {
  const current = shown.find(({ until }) => now < until);
  const post = posts.find(({ id }) => id === current?.id);
  const out = post ? outOf(post.state) : null;
  return current && post && out
    ? { post, out, since: current.until - HOLD }
    : null;
}

/** Where it is, and what is still to come. */
export const outSays = (
  { post: { state }, out: { channelId, at } }: Payoff,
  room: Room,
): string =>
  [
    `On ${inSentence(channelId, room)} since ${room.times.clock(at)}.`,
    followersOf(state, at, room),
    ...whyHeld(state, room),
  ]
    .filter((part) => part !== "")
    .join(" ");
