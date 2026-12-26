/** Where a text of a post stands on the page, and how to get there. */
import type { PostState } from "../../lib/newsroom.js";
import { placesOf } from "../../lib/places.js";
import { idIn, isAlt, type Field } from "../../lib/words.js";

const DETAILS = new Set<Field>(["slug", "excerpt", "tags", "brief"]);

/**
 * A text on whose tab the field is. The address, the summary, the tags and the
 * brief are only on the first one, and a description is where its file is.
 */
export function besideWhat(field: Field, state: PostState): Field {
  const places = placesOf(state);
  const user = isAlt(field)
    ? (places.find(({ mediaId }) => mediaId === idIn(field)) ??
      places.find(
        (one) =>
          state.coverId === idIn(field) && !one.mediaId && !one.withoutMedia,
      ))
    : DETAILS.has(field)
      ? places.at(0)
      : undefined;
  return user ? `text:${user.channelId}` : field;
}

/** Brings a field into view once its tab is open, with what is new in it. */
export function bringIntoView(root: Element | null, field: Field) {
  const look = (tries: number) => {
    const name = CSS.escape(field);
    const found =
      root?.querySelector(`[data-clash="${name}"]`) ??
      root?.querySelector(`[data-field="${name}"] [data-shown]`) ??
      root?.querySelector(`[data-field="${name}"]`);
    if (found) found.scrollIntoView({ block: "center" });
    else if (tries > 0) requestAnimationFrame(() => look(tries - 1));
  };
  // The tab is drawn first.
  requestAnimationFrame(() => look(20));
}
