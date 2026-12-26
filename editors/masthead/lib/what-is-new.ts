/**
 * What an approval would add: every part of a post that isn't approved yet, and
 * the tab of the Composer that shows it. A reviewer has only one tab open, so
 * the review names all of them. It reads the same `coverageOf` as the Desk.
 */
import { textAndMedia } from "../../../document-models/post/fingerprint.js";
import { countWords } from "./count-words.js";
import { coverageOf, hasNews, type Coverage } from "./coverage.js";
import { ink } from "./ink.js";
import type {
  ApprovedVersion,
  Destination,
  PostDoc,
  PostState,
} from "./newsroom.js";
import { placesOf } from "./places.js";
import type { Room } from "./room.js";
import { joined } from "./time.js";
import type { Field } from "./words.js";

export type PartKey =
  | Exclude<Field, "brief" | `alt:${string}`>
  /** A teaser that nobody has written, made from the title. */
  | `made:${string}`
  /** The place itself: that it is there, and what it gets. */
  | `place:${string}`
  /** An image or a video, with its description. */
  | `file:${string}`;

export interface NewPart {
  key: PartKey;
  /** Whose tab shows it. Null for the title, which stands above all of them. */
  channelId: string | null;
  /** No tab shows it, so the review has to. */
  isHidden: boolean;
  /** For the middle of a sentence. */
  name: string;
  text: string;
  /** What is approved in its place, or null if nothing is. */
  approved: string | null;
  newWords: number;
  /** Approved words that are gone, as they stood together. */
  gone: string[];
  /** What is new about it but words, such as `a new place`. */
  what: string | null;
}

export interface WhatIsNew {
  /** Nothing is approved yet, so all of it is new. */
  isFirst: boolean;
  /** In the order in which the Composer shows them, tab by tab. */
  parts: NewPart[];
  /** The places with something new in their tab. */
  places: ReadonlySet<string>;
  /** What was approved and isn't part of the post any more. */
  gone: string[];
  /** Something is new, but nothing that anybody could see. */
  onlySpace: boolean;
}

const ROLES: Record<Destination["role"], string> = {
  MAIN: "the main place now",
  TEASER: "a teaser now",
  COPY: "a copy now",
  POST: "on its own now",
};

/** The new words of a text, and the approved ones that are gone. */
function wordsIn(text: string, approved: string | null) {
  const parts = ink(text, approved);
  const fresh = parts.filter((part) => part.fresh);
  return {
    newWords: fresh.reduce((sum, part) => sum + countWords(part.text), 0),
    gone: parts.map((part) => part.gone.trim()).filter((run) => run !== ""),
  };
}

const usesBody = ({ role, text }: Destination) =>
  role !== "TEASER" && !text?.trim();

/** What is new about a place but its words, or null. */
function newAbout(
  place: Destination,
  state: PostState,
  version: ApprovedVersion | null,
): string | null {
  if (version === null) return null;
  const old = version.destinations.find(
    ({ channelId }) => channelId === place.channelId,
  );
  if (!old) return "a new place";
  const { mediaId } = textAndMedia(state, place);
  // A file that is new itself is named as such.
  const isKnown = version.media.some(({ id }) => id === mediaId);
  const image =
    old.withoutMedia !== place.withoutMedia
      ? place.withoutMedia
        ? "without an image now"
        : "with an image now"
      : old.mediaId !== place.mediaId && isKnown
        ? "another image now"
        : null;
  const news = [
    ...(old.role === place.role ? [] : [ROLES[place.role]]),
    ...(image === null ? [] : [image]),
    ...(old.text?.trim() && usesBody(place)
      ? ["the post’s text instead of its own"]
      : []),
  ];
  return news.length > 0 ? news.join(", ") : null;
}

/** The file that a place gets, as far as its module takes one. */
function fileOf(state: PostState, place: Destination, room: Room) {
  const { mediaId } = textAndMedia(state, place);
  const content = room.moduleOf(place.channelId)?.content;
  const takes = content?.image.use !== "none" || content.video.use !== "none";
  return takes || place.mediaId !== null ? mediaId : null;
}

export function whatIsNew(post: PostDoc, room: Room): WhatIsNew {
  const { state } = post;
  const coverage = coverageOf(post, room);
  const { version, gone } = coverage;
  const places = placesOf(state);
  const parts: NewPart[] = [];
  const add = (
    part: Pick<NewPart, "key" | "name" | "text" | "approved"> &
      Partial<NewPart>,
  ) => {
    const words = wordsIn(part.text, part.approved);
    const isNew = words.newWords > 0 || words.gone.length > 0 || part.what;
    if (!isNew) return;
    parts.push({
      channelId: null,
      isHidden: false,
      what: null,
      ...words,
      ...part,
    });
  };

  add({ key: "title", name: "the title", ...coverage.title });
  const body = { text: state.body, approved: version?.body ?? null };
  const shown = new Set<string>();
  const first = places.at(0)?.channelId;
  const withBody = places.find(usesBody)?.channelId;
  for (const place of places) {
    const { channelId } = place;
    const name = room.channelName(channelId);
    const what = newAbout(place, state, version);
    if (what !== null) {
      const none = { text: "", approved: "" };
      add({ key: `place:${channelId}`, name, channelId, ...none, what });
    }
    if (channelId === withBody) {
      add({ key: "body", name: "the text", channelId, ...body });
    }
    if (!usesBody(place)) {
      const own = coverage.places.find((one) => one.channelId === channelId)!;
      const key = place.text?.trim() ? "text" : "made";
      const { text, approved } = own;
      add({ key: `${key}:${channelId}`, name, channelId, text, approved });
    }
    const file = fileOf(state, place, room);
    if (file !== null && !shown.has(file)) {
      shown.add(file);
      addFile(file, { channelId });
    }
    if (channelId === first) addDetails(coverage, channelId);
  }
  if (withBody === undefined) {
    const name = "the post’s own text, which no place uses";
    add({ key: "body", name, isHidden: true, ...body });
  }
  for (const { id } of state.media) {
    if (!shown.has(id)) addFile(id, { isHidden: true });
  }

  function addFile(id: string, where: Partial<NewPart>) {
    const file = state.media.find((one) => one.id === id);
    if (!file) return;
    const old = version?.media.find((one) => one.id === id);
    const used = coverage.details.find(({ key }) => key === id);
    const noun = file.kind === "IMAGE" ? "the image" : "the video";
    const alt = file.alt.trim();
    const name =
      state.media.length > 1 && alt !== "" ? `${noun} “${alt}”` : noun;
    const isCover = state.coverId === id && version?.coverId !== id;
    // The words tell of another description, and the place of its own choice.
    const isTold =
      old?.alt !== file.alt ||
      parts.some(({ key }) => key === `place:${where.channelId}`);
    const use = where.isHidden ? "not used any more" : "used elsewhere, too";
    const isMoved = !isTold && used?.text !== used?.approved;
    const what =
      version === null
        ? null
        : !old
          ? "new"
          : isCover
            ? "the cover now"
            : isMoved
              ? use
              : null;
    const approved = version ? (old?.alt ?? "") : null;
    add({ key: `file:${id}`, name, text: file.alt, approved, what, ...where });
  }
  function addDetails({ details }: Coverage, channelId: string) {
    for (const [key, name] of [
      ["excerpt", "the summary"],
      ["slug", "the address"],
      ["tags", "the tags"],
    ] as const) {
      const detail = details.find((one) => one.key === key);
      if (detail) add({ ...detail, key, name, channelId });
    }
  }

  const keys = new Set(parts.map(({ key }) => key));
  const isNewIn = (place: Destination) =>
    parts.some(({ channelId }) => channelId === place.channelId) ||
    (usesBody(place) && keys.has("body")) ||
    keys.has(`file:${fileOf(state, place, room)}`);
  return {
    isFirst: version === null,
    parts,
    places: new Set(places.filter(isNewIn).map(({ channelId }) => channelId)),
    gone,
    onlySpace: parts.length === 0 && gone.length === 0 && hasNews(coverage),
  };
}

// ── in words ──────────────────────────────────────────────────────────────

const counted = (count: number, what: string) =>
  `${count} ${what}${count === 1 ? "" : "s"}`;

const goneWords = ({ gone }: NewPart) =>
  gone.reduce((sum, run) => sum + countWords(run), 0);

const isFile = ({ key }: NewPart) => key.startsWith("file:");

/** A file whose words are new is about its description. */
export const partName = (part: NewPart): string =>
  isFile(part) && part.what === null ? `${part.name}’s description` : part.name;

/** `12 words`, `a new place` or `3 words taken out`. */
export function partNews(part: NewPart): string {
  const { newWords, what } = part;
  if (what !== null) return what;
  if (newWords > 0) return counted(newWords, "word");
  const lost = goneWords(part);
  return lost > 0
    ? `${counted(lost, "word")} taken out`
    : "some signs taken out";
}

/** `Mastodon, 12 words`, `DEV, a new place` or `the text, 3 words taken out`. */
export const partSays = (part: NewPart): string =>
  `${partName(part)}, ${partNews(part)}`;

/** For the button that leads there: `Read Mastodon, 12 new words`. */
export function readSays(part: NewPart, newWords = part.newWords): string {
  if (part.what !== null || newWords === 0) return `Look at ${partSays(part)}`;
  return `Read ${partName(part)}, ${counted(newWords, "new word")}`;
}

/**
 * All of it, in a sentence or two, to stand beside the button that approves.
 * Where there is little room, only the first `most` parts are named.
 */
export function newSays(
  { isFirst, parts, gone, onlySpace }: WhatIsNew,
  most = Infinity,
): string {
  if (onlySpace) return "Only the space between words has changed.";
  if (parts.length === 0 && gone.length === 0) {
    return "Nothing is new since it was approved.";
  }
  if (isFirst) {
    const words = parts.reduce((sum, part) => sum + part.newWords, 0);
    const texts = parts.filter(({ key }) => /^(?:body|text|made)\b/.test(key));
    const what = [
      ...(parts.some(({ key }) => key === "title") ? ["the title"] : []),
      counted(texts.length, "text"),
    ];
    return `None of it is approved yet: ${joined(what)}, ${counted(words, "word")}.`;
  }
  const were = gone.length > 1 ? "were" : "was";
  const more = parts.length > most ? `; and ${parts.length - most} more` : "";
  return [
    ...(parts.length > 0
      ? [`New: ${parts.slice(0, most).map(partSays).join("; ")}${more}.`]
      : []),
    ...(gone.length > 0 ? [`${joined(gone)} ${were} taken out.`] : []),
  ].join(" ");
}
