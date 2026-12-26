/** Another text or file for the one place that has refused the post. */
import type { PostDoc, PostState } from "../../lib/newsroom.js";
import { compose } from "../../../../lib/compose.js";
import type { IntegrationModule } from "../../../../integrations/types.js";

export interface RefusedChange {
  text: string;
  mediaId: string | null;
  withoutMedia: boolean;
}

const placeIn = (state: PostState, channelId: string) =>
  state.destinations.find((one) => one.channelId === channelId);

/** What it had, to start from: its own text, or the one that was made for it. */
export function startOf(
  state: PostState,
  channelId: string,
  module: IntegrationModule | undefined,
): RefusedChange {
  const place = placeIn(state, channelId);
  const text =
    place?.text ??
    (module && place ? compose(state, channelId, module).markdown : state.body);
  return {
    text,
    mediaId: place?.mediaId ?? null,
    withoutMedia: place?.withoutMedia ?? false,
  };
}

/** The post with the change in it, for the preview and the checks. */
export function withChange(
  post: PostDoc,
  channelId: string,
  { text, mediaId, withoutMedia }: RefusedChange,
): PostDoc {
  const own = text.trim() === "" ? null : text;
  const destinations = post.state.destinations.map((one) =>
    one.channelId === channelId
      ? { ...one, text: own, mediaId, withoutMedia }
      : one,
  );
  return { ...post, state: { ...post.state, destinations } };
}

export const isSameChange = (one: RefusedChange, other: RefusedChange) =>
  one.text.trim() === other.text.trim() &&
  one.mediaId === other.mediaId &&
  one.withoutMedia === other.withoutMedia;

/** What is sent: only what is different, so nothing else is touched. */
export function changedParts(from: RefusedChange, to: RefusedChange) {
  const isText = from.text.trim() !== to.text.trim();
  const isFile =
    from.mediaId !== to.mediaId || from.withoutMedia !== to.withoutMedia;
  return {
    ...(isText ? { text: to.text } : {}),
    ...(isFile ? { mediaId: to.mediaId, withoutMedia: to.withoutMedia } : {}),
  };
}
