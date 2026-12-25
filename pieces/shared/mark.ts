/**
 * An HTML comment that a piece puts into an article, where readers don't see
 * it, to find the article by on a later try. A blog's own search looks into
 * comments too, so a mark has no word in it that a reader could search for.
 */
import { createHash } from "node:crypto";

/** How every mark starts. */
export const ANY_MARK = "<!-- zqjxk:";

/** The hash's digits, without the vowels that would make words of them. */
export const markOf = (deliveryId: string) =>
  `${ANY_MARK}${createHash("sha256").update(deliveryId).digest("hex").slice(0, 16).replaceAll("a", "x").replaceAll("e", "z")} -->`;
