/** Copies of images from other servers, in memory: as the server makes them. */
import { hostOf, outsideIn } from "./outside.js";
import type { OutsideImage, PostDoc } from "./newsroom.js";

/** So long the pretended server needs for one, in milliseconds. */
const TAKES = 1500;
/** In an address, it pretends that there is no such image. */
const MISSING = /gone|missing/;
/** That there is one only once somebody has it tried again. */
const LATER = /later/;
/** That the other server is slow, so that it takes several tries. */
const SLOW = /slow/;
const TRIES = 8;

const WITHOUT: readonly string[] = [
  "IDEA",
  "DRAFT",
  "CHANGES_REQUESTED",
  "ARCHIVED",
];

/** A picture with the name of its server, in place of the real one. */
const picture = (url: string) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 260"><rect width="400" height="260" fill="#8cd3f7"/><circle cx="200" cy="112" r="56" fill="#000"/><text x="200" y="222" text-anchor="middle" font-family="sans-serif" font-size="18">Copy of ${hostOf(url)}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
};

export function createCopies(now: () => number) {
  /** When the copying of each began, by post and address. */
  const since = new Map<string, number>();
  /** Those that somebody has had tried again. */
  const again = new Set<string>();
  /** The same object as long as nothing has changed. */
  const docs = new WeakMap<PostDoc, { doc: PostDoc; says: string }>();

  function stateOf(postId: string, url: string): OutsideImage {
    const key = `${postId} ${url}`;
    const start = since.get(key) ?? now();
    since.set(key, start);
    const passed = now() - start;
    if (passed < TAKES) return { url, state: "COPYING", why: null };
    if (SLOW.test(url) && passed < TRIES * TAKES) {
      const why = `${hostOf(url)} doesn’t answer.`;
      return { url, state: "COPYING", why };
    }
    const isGone = MISSING.test(url) || (LATER.test(url) && !again.has(key));
    return isGone
      ? { url, state: "FAILED", why: "Its website says that it isn’t there." }
      : { url, state: "COPIED", why: null };
  }

  return {
    /** The post with what has become of the images in its texts. */
    with(post: PostDoc): PostDoc {
      if (WITHOUT.includes(post.state.status)) return post;
      const outside = outsideIn(post.state).map(({ url }) =>
        stateOf(post.id, url),
      );
      if (outside.length === 0) return post;
      const says = JSON.stringify(outside);
      const before = docs.get(post);
      if (before?.says === says) return before.doc;
      const doc = { ...post, outside };
      docs.set(post, { doc, says });
      return doc;
    },
    /** Has one tried again, unless there is a copy. */
    again({ id, outside }: PostDoc, url: string) {
      const image = outside.find((one) => one.url === url);
      if (!image) return false;
      const key = `${id} ${url}`;
      again.add(key);
      if (image.state === "FAILED") since.set(key, now());
      return true;
    },
    load: ({ outside }: PostDoc, url: string): string | null =>
      outside.some((one) => one.url === url && one.state === "COPIED")
        ? picture(url)
        : null,
  };
}
