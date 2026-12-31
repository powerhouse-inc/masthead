/**
 * Images in a text that lie on other servers. Masthead copies them once the post
 * is sent for a review, and what goes out has the copies. So a reviewer has to
 * see exactly those, and nobody can approve a post while one is missing.
 */
import { renderMarkdown } from "../../../lib/markdown.js";
import type { OutsideImage, PostDoc, PostState } from "./newsroom.js";
import { fingerprintOf } from "./of-state.js";

/** As `renderMarkdown` writes it. */
const IMAGE = /<img src="([^"]*)" alt="([^"]*)"/g;

const NAMED: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
};
export const unescaped = (value: string) =>
  value.replace(/&(?:amp|lt|gt|quot);/g, (entity) => NAMED[entity]);

export interface ImageInText {
  url: string;
  alt: string;
}

const known = new Map<string, readonly ImageInText[]>();

function imagesOf(markdown: string): readonly ImageInText[] {
  if (!markdown.includes("](")) return [];
  const before = known.get(markdown);
  if (before) return before;
  const found = [...renderMarkdown(markdown).html.matchAll(IMAGE)].map(
    ([, url, alt]) => ({ url: unescaped(url), alt: unescaped(alt) }),
  );
  if (known.size > 200) known.clear();
  known.set(markdown, found);
  return found;
}

/** All of them, each once: in the post's text, and where a place has its own. */
export function outsideIn({
  body,
  destinations,
}: Pick<PostState, "body" | "destinations">): ImageInText[] {
  const own = destinations.flatMap(({ role, text }) =>
    (role === "MAIN" || role === "COPY") && text?.trim() ? [text] : [],
  );
  const all = [body, ...own].flatMap(imagesOf);
  return all.filter(
    ({ url }, index) => all.findIndex((one) => one.url === url) === index,
  );
}

/** Whether an approval of one covers the other. */
export const isSameText = (one: PostDoc, other: PostDoc) =>
  one === other || fingerprintOf(one.state) === fingerprintOf(other.state);

/**
 * A post as somebody has opened it, with what the server has found out since: a
 * copy of an image can arrive while they read, or that it may be out somewhere,
 * and that changes nothing in the text.
 */
export const shownOf = (read: PostDoc | null, now: PostDoc): PostDoc | null =>
  read === null ||
  (read.outside === now.outside && read.mayBeOut === now.mayBeOut) ||
  !isSameText(read, now)
    ? read
    : { ...read, outside: now.outside, mayBeOut: now.mayBeOut };

export const hostOf = (url: string): string =>
  URL.parse(url)?.host ?? "another website";

/** Why a post can't be approved because of them yet, or null if it can. */
export function whyImagesWait({
  outside,
}: Pick<PostDoc, "outside">): string | null {
  const failed = outside.find(({ state }) => state === "FAILED");
  if (failed) {
    return `The image from ${hostOf(failed.url)} can’t be had. ${failed.why ?? ""} Have it copied again, or ask for changes: somebody has to take it out, or put in another one.`.replace(
      /  +/g,
      " ",
    );
  }
  const waiting = outside.filter(({ state }) => state === "COPYING");
  if (waiting.length === 0) return null;
  const stuck = waiting.find(({ why }) => why !== null);
  if (stuck) {
    return `The image from ${hostOf(stuck.url)} isn’t copied yet. ${stuck.why} Masthead tries again by itself.`;
  }
  return waiting.length === 1
    ? `The image from ${hostOf(waiting[0].url)} is still being copied. That takes a moment.`
    : `${waiting.length} images are still being copied. That takes a moment.`;
}

/** Whether both lists say the same, so that a post needn't be drawn again. */
export const areSame = (
  one: readonly OutsideImage[],
  other: readonly OutsideImage[],
) =>
  one.length === other.length &&
  one.every(
    ({ url, state, why }, index) =>
      other[index].url === url &&
      other[index].state === state &&
      other[index].why === why,
  );
