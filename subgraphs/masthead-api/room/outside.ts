/**
 * What has become of the images from other servers in a post's texts. Whoever
 * copies them says so here: nobody does yet, so there are none. Once a state has
 * changed, call `afterChange` of `news.ts` with the post's id.
 */
import type { PostDocument } from "../post-access.js";
import type { PublicationDocument } from "../permissions/find.js";

export interface OutsideImage {
  /** Its address, as the text has it. */
  url: string;
  state: "COPYING" | "COPIED" | "FAILED";
  /** Why it can't be had, for people. Null unless it is `FAILED`. */
  why: string | null;
}

export type OutsideImages = (
  post: PostDocument,
  publication: PublicationDocument,
) => Promise<OutsideImage[]>;

const KEY = Symbol.for("masthead.room.outside");
const holder = globalThis as { [KEY]?: OutsideImages };

export function setOutsideImages(find: OutsideImages | undefined): void {
  holder[KEY] = find;
}

export const outsideImagesOf: OutsideImages = async (post, publication) =>
  (await holder[KEY]?.(post, publication)) ?? [];
