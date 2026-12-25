/** What each place gets, beside what it would have got when last approved. */
import { compose } from "../../../lib/compose.js";
import type { PostDoc, PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { placesOf } from "./standing.js";

export interface PlaceText {
  channelId: string;
  moduleId: string;
  name: string;
  /** Markdown for a long place, else plain text, with `{link}` still in it. */
  text: string;
  /** Null if this place never had an approved text. */
  approved: string | null;
  /** The whole post, not a short text. */
  isLong: boolean;
}

/** The post as it was approved, as far as its words go. */
function asApproved({ state, approved }: PostDoc): PostState | null {
  if (approved === null) return null;
  const { title, excerpt, body, texts } = approved;
  return {
    ...state,
    title,
    excerpt,
    body,
    destinations: state.destinations
      .filter(({ channelId }) => channelId in texts)
      .map((place) => ({ ...place, text: texts[place.channelId] })),
  };
}

export function textsOf(post: PostDoc, room: Room): PlaceText[] {
  const before = asApproved(post);
  return placesOf(post.state).flatMap(({ channelId }) => {
    const module = room.moduleOf(channelId);
    if (!module) return [];
    const textIn = (state: PostState) =>
      compose(state, channelId, module).markdown;
    const hadIt = before?.destinations.some(
      (place) => place.channelId === channelId,
    );
    return [
      {
        channelId,
        moduleId: module.id,
        name: room.channelName(channelId),
        text: textIn(post.state),
        approved: before && hadIt ? textIn(before) : null,
        isLong: module.content.shape === "article",
      },
    ];
  });
}
