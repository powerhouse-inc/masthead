/**
 * Where a post may be out already although it is to be approved: it was published
 * before, and nobody could say what became of it there. The server asks a person
 * before it sends anything to such a place, and whoever approves has to know.
 */
import type { MayBeOut, PostDoc } from "./newsroom.js";
import { inSentence } from "./places.js";
import type { Room } from "./room.js";
import { joined } from "./time.js";

/** Once it is on its way, its places say it by themselves. */
const ON_ITS_WAY = ["PUBLISHING", "PUBLISHED", "ARCHIVED"];

export const maybeOutOf = (
  { state, mayBeOut }: PostDoc,
  only?: string,
): readonly MayBeOut[] =>
  only === undefined
    ? ON_ITS_WAY.includes(state.status)
      ? []
      : mayBeOut
    : mayBeOut.filter(({ channelId }) => channelId === only);

/** All that is said of it: what was read counts only as long as it says that. */
export const maybeOutKey = ({ channelId, state, at }: MayBeOut): string =>
  `${channelId} ${state} ${at}`;

/** For the list of what is new, after the name of the place. */
export const MAYBE_OUT: Record<MayBeOut["state"], string> = {
  UNCLEAR: "may be out there already",
  SENDING: "may be on its way there",
  SENT: "is out there already",
};

/** Where, since when, and what comes of an approval. */
export function maybeOutSays(
  { channelId, state, at }: MayBeOut,
  { state: { destinations, status } }: PostDoc,
  room: Room,
  now: number,
): string {
  const name = inSentence(channelId, room);
  const when = at === null ? null : room.times.when(Date.parse(at), now);
  const since = when === null ? "" : ` since ${when}`;
  const what = {
    UNCLEAR: `This post may be out on ${name} already. It was sent ${when ?? "before"}, and nobody knows whether it arrived. Look there first.`,
    SENDING: `An earlier version of this post is on its way to ${name}${since}, and may arrive. Look there first.`,
    SENT: `An earlier version of this post is out on ${name}${since}.`,
  }[state];
  const goes = destinations.some((one) => one.channelId === channelId);
  const then = !goes
    ? `This time it doesn’t go to ${name}.`
    : `${status === "IN_REVIEW" ? "You can approve it all the same: " : ""}Masthead asks an editor before it sends anything to ${name} again.`;
  return `${what} ${then}`;
}

/** To stand after a sentence that says when the post goes out. Empty for most. */
export function asksFirst(post: PostDoc, room: Room): string {
  const { destinations } = post.state;
  const names = maybeOutOf(post)
    .filter((out) =>
      destinations.some(({ channelId }) => channelId === out.channelId),
    )
    .map(({ channelId }) => inSentence(channelId, room));
  return names.length === 0
    ? ""
    : ` It may be out on ${joined(names)} already, so Masthead asks an editor before it sends anything there.`;
}

/** Whether both say the same, so that nothing has to be read again. */
export const isSameOut = (
  one: readonly MayBeOut[],
  other: readonly MayBeOut[],
): boolean =>
  one.map(maybeOutKey).join("\n") === other.map(maybeOutKey).join("\n");

export const OUT_MEANWHILE =
  "Masthead has just learned more about where this post may be out already, so nothing was approved. Read that first, and then approve it.";
