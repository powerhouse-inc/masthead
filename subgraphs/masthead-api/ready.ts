/** Where a post may go, and what stands between it and its review. */
import type { GlobalStateOf } from "document-model";
import type { Post } from "../../document-models/post/index.js";
import type { Publication } from "../../document-models/publication/index.js";
import { blocking, problems, type Problem } from "../../lib/compose.js";
import { channelsOf, modulesOf } from "../../lib/publication.js";
import { ChannelNotFound } from "../../document-models/publication/v1/errors.js";
import { problem, refusal } from "./errors.js";

type PostState = GlobalStateOf<typeof Post>;
type PublicationState = GlobalStateOf<typeof Publication>;

/** Places have to be channels that exist, in a role that they offer. */
export function requireChannels(
  places: PostState["destinations"],
  publication: PublicationState,
): void {
  const moduleOf = modulesOf(publication);
  for (const { channelId, role } of places) {
    const module = moduleOf(channelId);
    if (!module) {
      throw refusal(new ChannelNotFound(), {
        ChannelNotFound:
          "One of the channels doesn't exist any more. Remove it from the post, or choose another one.",
      });
    }
    if (!module.content.roles.includes(role)) {
      throw problem(
        "INVALID",
        `${module.name} can't be used in this way. Choose another role for it, or remove it.`,
        { channelId },
      );
    }
  }
}

/** What stands in the way of the post, or of one of its places. */
function requireNone(
  post: PostState,
  publication: PublicationState,
  isMeant: (found: Problem) => boolean,
): void {
  const found = blocking(
    problems(post, modulesOf(publication), channelsOf(publication)),
  ).filter(isMeant);
  if (found.length === 0) return;
  throw problem(
    "PROBLEMS",
    "The post isn't ready yet. Look at what is missing, and try again.",
    { problems: found },
  );
}

/** Refuses a post that couldn't go out as it is, and says all that is missing. */
export function requireReady(
  post: PostState,
  publication: PublicationState,
): void {
  const hasMain = post.destinations.some(({ role }) => role === "MAIN");
  if (hasMain && !post.slug) {
    throw problem(
      "REFUSED",
      "The post has no address yet. Give it one, such as our-first-day.",
    );
  }
  requireNone(post, publication, () => true);
}

/**
 * The same for one place, while the others may be out already. What the post has
 * too much of counts here as well.
 */
export const requirePlaceReady = (
  post: PostState,
  publication: PublicationState,
  channelId: string,
): void =>
  requireNone(post, publication, (found) =>
    [channelId, null].includes(found.channelId),
  );
