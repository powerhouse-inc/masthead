/**
 * Whether a yes to a post that somebody has read may count for the post as it is
 * now. It covers every word, image and place, and what the page says about them:
 * which images are copied, and where the post may be out already.
 */
import { isSameOut, maybeOutOf } from "./may-be-out.js";
import type { PostDoc } from "./newsroom.js";
import { areSame, isSameText } from "./outside.js";

export const isAsRead = (read: PostDoc, now: PostDoc): boolean =>
  read === now ||
  (isSameText(read, now) &&
    areSame(read.outside, now.outside) &&
    isSameOut(read.mayBeOut, now.mayBeOut));

/** Only the notices, of the one place if it is about that alone. */
export const areNoticesAsRead = (
  read: PostDoc,
  now: PostDoc,
  channelId?: string,
): boolean =>
  channelId === undefined
    ? isSameOut(read.mayBeOut, now.mayBeOut)
    : isSameOut(maybeOutOf(read, channelId), maybeOutOf(now, channelId));
