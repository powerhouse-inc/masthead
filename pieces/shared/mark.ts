/**
 * An HTML comment that a piece puts into an article, where readers don't see
 * it, to find the article by on a later try.
 */
import { createHash } from "node:crypto";

/** How every mark starts. */
export const ANY_MARK = "<!-- masthead:";

export const markOf = (deliveryId: string) =>
  `${ANY_MARK}${createHash("sha256").update(deliveryId).digest("hex").slice(0, 16)} -->`;
