/** Names for the parts of a post, and who has changed which of them. */
import type { PostState } from "../../lib/newsroom.js";
import type { Room } from "../../lib/room.js";
import { capital, joined } from "../../lib/time.js";
import { idIn, isAlt, isPlace, type Field } from "../../lib/words.js";
import { newWordsIn, type News } from "./news.js";

const NAMES: Partial<Record<Field, string>> = {
  title: "the title",
  slug: "the address",
  excerpt: "the summary",
  tags: "the tags",
  body: "the text",
  brief: "the brief",
};

export function fieldName(field: Field, room: Room): string {
  if (isPlace(field)) return `the text for ${room.channelName(idIn(field))}`;
  if (isAlt(field)) return "a description";
  return NAMES[field] ?? field;
}

/** `Dario`, `Dario and Kim`, `you, in another window`, or `somebody`. */
export const namesOf = (by: readonly string[], room: Room): string => {
  const names = by.map((id) =>
    id === room.me.id ? "you, in another window," : room.shortName(id),
  );
  return names.length > 0 ? joined(names) : "somebody";
};

const fileName = (state: PostState, id: string) =>
  state.media.find((file) => file.id === id)?.kind === "VIDEO"
    ? "a video"
    : "an image";

/** What one person did, such as `changed the text and added Bluesky`. */
function deedsOf(
  news: readonly News[],
  room: Room,
  state: PostState,
  isCounted: boolean,
) {
  const changed: string[] = [];
  const others: string[] = [];
  for (const one of news) {
    if (one.what === "words") {
      const words = newWordsIn(one);
      // An address and tags have no words to count.
      const hasCount =
        isCounted && one.field !== "slug" && one.field !== "tags";
      const many = `${words} new ${words === 1 ? "word" : "words"}`;
      changed.push(
        fieldName(one.field, room) +
          (!hasCount ? "" : words > 0 ? ` (${many})` : " (words taken out)"),
      );
    } else if (one.what === "cover") changed.push("the cover");
    else if (one.what === "place") {
      const name = room.channelName(one.channelId);
      if (one.now === "new") others.push(`added ${name}`);
      else if (one.now === "gone") others.push(`took ${name} out`);
      else changed.push(`how ${name} gets it`);
    } else if (one.now === "new") {
      others.push(`added ${fileName(state, one.mediaId)}`);
    } else others.push("took a file out");
  }
  return joined([
    ...(changed.length > 0 ? [`changed ${joined(changed)}`] : []),
    ...others,
  ]);
}

/**
 * Who has changed what, a sentence for each. With the number of new words one
 * sees that there are more of them since one has looked.
 */
export function newsSays(
  news: readonly News[],
  room: Room,
  state: PostState,
  isCounted = true,
): string {
  const groups = new Map<string, News[]>();
  for (const one of news) {
    const key = one.by.toSorted().join();
    groups.set(key, [...(groups.get(key) ?? []), one]);
  }
  return [...groups.values()]
    .map((some) => {
      const who = capital(namesOf(some[0].by, room));
      return `${who} ${deedsOf(some, room, state, isCounted)}.`;
    })
    .join(" ");
}
