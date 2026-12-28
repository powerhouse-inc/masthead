/**
 * The blog, as the publisher sees it: one more place, only that nothing is sent
 * anywhere. `../blog/runtime.ts` sets the real one with `setBlogPlace`.
 */
import type { SendResult } from "../engine/results.js";
import type { Copy } from "./copies.js";

/** An article that is to answer at its address, or does already. */
export interface BlogArticle {
  postId: string;
  publicationId: string;
  copy: Copy;
  /** When the publisher first asked for it. */
  since: Date;
}

export interface BlogPlace {
  /**
   * Whether the article answers at its address, from the sealed copy. Called
   * again every few seconds while it says "running", and after a crash, so
   * asking twice has to change nothing.
   *
   * - "sent" with the article's `url`, once it answers there;
   * - "running" while it doesn't yet;
   * - "refused" with a reason for people, once somebody has to look.
   */
  publish(article: BlogArticle): Promise<SendResult>;
}

/** Until there is one, nobody is told that an article is out. */
const NONE: BlogPlace = {
  publish: () =>
    Promise.resolve({
      kind: "refused",
      reason: "The blog isn't running on this Switchboard. Nothing was posted.",
    }),
};

const KEY = Symbol.for("masthead.blog-place");
const holder = globalThis as { [KEY]?: BlogPlace };

export const blogPlace = (): BlogPlace => holder[KEY] ?? NONE;

export function setBlogPlace(place: BlogPlace | undefined): void {
  holder[KEY] = place;
}
