/**
 * What a platform makes of a short text that it gets as it is typed: which parts
 * become links, hashtags and names. Where the piece marks them itself, these are
 * the piece's own functions.
 */
import twitterText from "twitter-text";
import { hashtagsIn as blueskyTags } from "../../integrations/bluesky/tags.js";
import { linksIn } from "../text.js";

export interface TextMark {
  from: number;
  to: number;
  is: "link" | "tag" | "name";
}

const mark =
  (is: TextMark["is"]) =>
  ([from, to]: [number, number]): TextMark => ({ from, to, is });

/** A `#` and one word with a letter in it, unless a longer word ends there. */
const HASHTAG =
  /(?<![\p{L}\p{M}\p{N}_/&#])#(?=[\p{L}\p{M}\p{N}_]*\p{L})[\p{L}\p{M}\p{N}_]+/gu;
/** `@name`, or `@name@server`. */
const FEDIVERSE_NAME =
  /(?<![=/\p{L}\p{N}_])@\w+(?:[.-]+\w+)*(?:@[\p{L}\p{N}_]+(?:[.-]+[\p{L}\p{N}_]+)*)?/gu;
const TELEGRAM_NAME = /(?<![\p{L}\p{N}_@/.])@[a-z]\w{4,31}\b/giu;

/** twitter-text takes time by the square of a run without spaces. */
const LONG_RUN = /\S{2001}/;

const found = (text: string, pattern: RegExp, is: TextMark["is"]) =>
  [...text.matchAll(pattern)].map(({ index, 0: all }) =>
    mark(is)([index, index + all.length]),
  );
const links = (text: string) => linksIn(text).map(mark("link"));

/** Also `www.example.com` and `example.com`, which these take as links. */
const looseLinks = (text: string) =>
  LONG_RUN.test(text)
    ? links(text)
    : twitterText
        .extractUrlsWithIndices(text)
        .map(({ indices }) => mark("link")(indices));

function onX(text: string): TextMark[] {
  if (LONG_RUN.test(text)) return links(text);
  return twitterText.extractEntitiesWithIndices(text).map((entity) => {
    const is =
      "url" in entity ? "link" : "screenName" in entity ? "name" : "tag";
    return mark(is)(entity.indices);
  });
}

const PLACES: Partial<Record<string, (text: string) => TextMark[]>> = {
  x: onX,
  mastodon: (text) => [
    ...links(text),
    ...found(text, HASHTAG, "tag"),
    ...found(text, FEDIVERSE_NAME, "name"),
  ],
  bluesky: (text) => [
    ...links(text),
    ...blueskyTags(text).map(({ from, to }) => mark("tag")([from, to])),
  ],
  // Its piece escapes names, so that nobody is mentioned.
  linkedin: (text) => [...links(text), ...found(text, HASHTAG, "tag")],
  telegram: (text) => [
    ...looseLinks(text),
    ...found(text, HASHTAG, "tag"),
    ...found(text, TELEGRAM_NAME, "name"),
  ],
};

/** In their order, and none on another: what comes first stays. */
export function marksIn(moduleId: string, text: string): TextMark[] {
  const all = (PLACES[moduleId] ?? links)(text);
  const kept: TextMark[] = [];
  for (const one of all.toSorted((a, b) => a.from - b.from || b.to - a.to)) {
    if (one.from >= (kept.at(-1)?.to ?? 0)) kept.push(one);
  }
  return kept;
}

/** The places that tell somebody whose name is in the text. */
const TELLS = new Set(["x", "mastodon"]);

/** Whom the text would notify, each once. */
export const namesToldBy = (moduleId: string, text: string): string[] =>
  TELLS.has(moduleId)
    ? [
        ...new Set(
          marksIn(moduleId, text)
            .filter(({ is }) => is === "name")
            .map(({ from, to }) => text.slice(from, to)),
        ),
      ]
    : [];
