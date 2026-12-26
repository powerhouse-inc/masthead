/** What others have changed in a post since one last looked. */
import type { PostDoc } from "../../lib/newsroom.js";
import { wordsFrom } from "../../lib/ink.js";
import { isSaved, type Field, type Words } from "../../lib/words.js";

type Changed =
  /** The text as one last read it, and as it is now. */
  | { what: "words"; field: Field; was: string; now: string }
  | { what: "place"; channelId: string; now: "new" | "gone" | "changed" }
  | { what: "file"; mediaId: string; now: "new" | "gone" }
  | { what: "cover" };

/** `by` is empty if nobody can tell who it was. */
export type News = Changed & { by: readonly string[] };

const keyOf = (news: Changed): string =>
  news.what === "words"
    ? news.field
    : news.what === "place"
      ? `place:${news.channelId}`
      : news.what === "file"
        ? `file:${news.mediaId}`
        : "cover";

/** Whose words are new in a text. If words are only gone, who changed it last. */
export function writersOf(
  field: Field,
  was: string,
  { state, ...post }: PostDoc,
) {
  const text = wordsIn(state, field);
  const stretches = post.authors[field] ?? [];
  const writers = new Set<string>();
  let [index, end, at] = [0, stretches.at(0)?.length ?? 0, 0];
  for (const { word, from } of wordsFrom(was, text)) {
    while (at >= end && index < stretches.length - 1) {
      end += stretches[++index].length;
    }
    const writer = at < end ? stretches[index].by : null;
    // Only new words, each of which is one person's.
    if (from < 0 && writer !== null) writers.add(writer);
    at += word.length;
  }
  if (writers.size === 0 && post.changedBy) writers.add(post.changedBy);
  return [...writers];
}

function wordsIn(state: PostDoc["state"], field: Field): string {
  const [kind, id] = field.split(/:(.*)/s);
  if (kind === "text") {
    return state.destinations.find((one) => one.channelId === id)?.text ?? "";
  }
  if (kind === "alt")
    return state.media.find((one) => one.id === id)?.alt ?? "";
  if (field === "tags") return state.tags.join(", ");
  return String(state[field as "title" | "slug" | "body"] ?? "");
}

/**
 * What differs in the newer post, beside what one has changed oneself: `known`
 * are the words that the server had when one last heard of it, one's own
 * included.
 */
export function newsBetween(
  before: PostDoc,
  after: PostDoc,
  known: Words,
  words: Words,
  /** Null if one's own is only a text, and all else is somebody else's. */
  me: string | null,
): News[] {
  const news: News[] = [];
  const steps = after.state.contentRevision - before.state.contentRevision;
  // After several changes only the last one has a name.
  const by =
    me !== null && steps <= 1 && after.changedBy ? [after.changedBy] : [];
  for (const [name, text = ""] of Object.entries(words)) {
    const field = name as Field;
    const was = known[field];
    if (was === undefined || isSaved(field, was, text)) continue;
    const by = writersOf(field, was, after);
    news.push({ what: "words", field, was, now: text, by });
  }
  // One's own places and files are no news, but nobody else knows them so well.
  if (steps <= 1 && after.changedBy === me) return news;

  const [old, now] = [before.state, after.state];
  for (const place of now.destinations) {
    const { channelId, role, mediaId, withoutMedia, delayMinutes } = place;
    const was = old.destinations.find((one) => one.channelId === channelId);
    const isSame =
      was?.role === role &&
      was.mediaId === mediaId &&
      was.withoutMedia === withoutMedia &&
      was.delayMinutes === delayMinutes;
    if (isSame) continue;
    const change = was ? "changed" : "new";
    news.push({ what: "place", channelId, now: change, by });
  }
  for (const { channelId } of old.destinations) {
    if (!now.destinations.some((one) => one.channelId === channelId)) {
      news.push({ what: "place", channelId, now: "gone", by });
    }
  }
  for (const { id } of now.media) {
    if (!old.media.some((one) => one.id === id)) {
      news.push({ what: "file", mediaId: id, now: "new", by });
    }
  }
  for (const { id } of old.media) {
    if (!now.media.some((one) => one.id === id)) {
      news.push({ what: "file", mediaId: id, now: "gone", by });
    }
  }
  if (old.coverId !== now.coverId) news.push({ what: "cover", by });
  return news;
}

const counted = new WeakMap<object, number>();

/** How many words are new in a text that somebody has changed. */
export function newWordsIn(one: { was: string; now: string }): number {
  const known = counted.get(one);
  if (known !== undefined) return known;
  const isNew = ({ word, from }: { word: string; from: number }) =>
    from < 0 && word.trim() !== "";
  const { length } = wordsFrom(one.was, one.now).filter(isNew);
  counted.set(one, length);
  return length;
}

/** One line for each thing, with everybody who has changed it. */
export function withNews(all: readonly News[], more: readonly News[]): News[] {
  const byKey = new Map(all.map((news) => [keyOf(news), news]));
  for (const news of more) {
    const key = keyOf(news);
    const before = byKey.get(key);
    const by = [...new Set([...(before?.by ?? []), ...news.by])];
    if (news.what !== "words" || before?.what !== "words") {
      byKey.set(key, { ...news, by });
    } else if (isSaved(news.field, before.was, news.now)) {
      // It is as one had read it again.
      byKey.delete(key);
    } else byKey.set(key, { ...news, was: before.was, by });
  }
  return [...byKey.values()];
}

/** What is left once somebody has read `seen`: all that came in after it. */
export const withoutSeen = (
  news: readonly News[],
  seen: readonly News[],
  post: PostDoc,
): News[] =>
  news.flatMap((one) => {
    if (seen.includes(one)) return [];
    const last = seen.find((other) => keyOf(other) === keyOf(one));
    if (last?.what !== "words" || one.what !== "words") return [one];
    const { field, now } = one;
    const was = last.now;
    return isSaved(field, was, now)
      ? []
      : [{ ...one, was, by: writersOf(field, was, post) }];
  });
