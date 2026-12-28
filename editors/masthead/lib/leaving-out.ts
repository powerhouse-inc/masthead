/** Giving up on a place of a post that is on its way: what comes of it. */
import type { PostDoc } from "./newsroom.js";
import { inSentence } from "./places.js";
import type { Room } from "./room.js";
import { quoted } from "./standing.js";
import { joined } from "./time.js";

/**
 * What to say before. Nothing for a place that has failed: it certainly isn't
 * out, and the rest is on the button.
 */
export function leaveOutSays(
  { state }: PostDoc,
  channelId: string,
  followers: readonly string[],
  room: Room,
): string[] {
  const { deliveries } = state;
  const status = deliveries.find((one) => one.channelId === channelId)?.status;
  const name = inSentence(channelId, room);
  const what = (() => {
    switch (status) {
      case "WAITING":
      case "QUEUED":
        return `Nothing goes to ${name} then.`;
      case "SENDING":
      case "UNCLEAR":
        return channelId === "blog"
          ? "The article is taken off the blog then, and its link leads nowhere."
          : `It may be out on ${name} all the same, and leaving it out takes nothing back there. If this post goes out again, Masthead asks before it sends anything to ${name}.`;
      case "NEEDS_ACTION":
        return `Nobody has to publish it on ${name} any more. If somebody already has, it stays there.`;
      default:
        return null;
    }
  })();
  if (what === null) return [];
  const isLast = deliveries.every(
    (one) =>
      one.status === "SKIPPED" ||
      one.channelId === channelId ||
      followers.includes(one.channelId),
  );
  return [
    what,
    ...(followers.length > 0
      ? [
          `${joined(followers.map(room.channelName))} ${followers.length > 1 ? "wait" : "waits"} for its link, so ${followers.length > 1 ? "they are" : "it is"} left out, too.`,
        ]
      : []),
    ...(isLast
      ? ["No other place is left, so the post is a draft again afterwards."]
      : []),
  ];
}

/** Once it is done, from the post as it is by then. */
export function leftOutSays(
  post: PostDoc,
  channelId: string,
  followers: readonly string[],
  room: Room,
): string {
  const { status, deliveries } = post.state;
  const name = inSentence(channelId, room);
  const its = deliveries.find((one) => one.channelId === channelId);
  // It was out already, as the server found.
  if (its?.status === "SENT") {
    return `${quoted(post)} is out on ${name} already, so it counts as that.`;
  }
  const names = joined(followers.map(room.channelName));
  const left = `Left ${name} out of ${quoted(post)}${names ? `, and ${names} with it` : ""}.`;
  return status === "DRAFT" ? `${left} It is a draft again.` : left;
}
