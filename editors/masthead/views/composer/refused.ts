/** Another text or file for the one place that has refused the post. */
import type { PostDoc, PostState } from "../../lib/newsroom.js";
import { channelTrouble } from "../../lib/places.js";
import type { Room } from "../../lib/room.js";
import { compose } from "../../../../lib/compose.js";
import type { IntegrationModule } from "../../../../integrations/types.js";

export interface RefusedChange {
  text: string;
  mediaId: string | null;
  withoutMedia: boolean;
}

/**
 * Whether a place has refused the post and could take another text now. While
 * its channel is off, anything would be refused, so that comes first.
 */
export const canRewrite = (
  { status, deliveries }: PostState,
  channelId: string,
  room: Room,
): boolean =>
  status === "PUBLISHING" &&
  deliveries.some(
    (one) => one.channelId === channelId && one.status === "FAILED",
  ) &&
  channelTrouble(channelId, room) === null;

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

/** What somebody has rewritten and not sent yet, by place. */
type Rewrites = Partial<Record<string, RefusedChange>>;

const rewritesIn = (kept: string): Rewrites => {
  try {
    return (JSON.parse(kept || "{}") as Rewrites | null) ?? {};
  } catch {
    return {};
  }
};

export const rewriteOf = (kept: string, channelId: string) =>
  rewritesIn(kept)[channelId] ?? null;

/** All that somebody has rewritten and not sent. */
export const rewritesOf = (
  kept: string,
): { channelId: string; change: RefusedChange }[] =>
  Object.entries(rewritesIn(kept)).flatMap(([channelId, change]) =>
    change ? { channelId, change } : [],
  );

/** Of two pages: for a place that both have rewritten, one after the other. */
export function joinRewrites(older: string, now: string): string {
  const [before, after] = [rewritesIn(older), rewritesIn(now)];
  const all = { ...before, ...after };
  for (const [channelId, one] of Object.entries(before)) {
    const other = after[channelId];
    if (one && other && one.text !== other.text) {
      all[channelId] = { ...other, text: `${one.text}\n\n${other.text}` };
    }
  }
  return JSON.stringify(all);
}

/** Null forgets the one for this place. Those for the others stay. */
export function withRewrite(
  kept: string,
  channelId: string,
  change: RefusedChange | null,
): string {
  const { [channelId]: _, ...others } = rewritesIn(kept);
  const all = change ? { ...others, [channelId]: change } : others;
  return Object.keys(all).length > 0 ? JSON.stringify(all) : "";
}
