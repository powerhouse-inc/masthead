/**
 * Keeps the objects of the page's copy that say the same as before, so that a
 * page draws only what has changed: also after a restart of the Switchboard,
 * when everything comes once more.
 */
import type { PageCopy, PagePost } from "../../../../lib/page-copy.js";

const isSame = (one: unknown, other: unknown) =>
  one === other || JSON.stringify(one) === JSON.stringify(other);

/** For what is small. */
export const kept = <T>(before: T, after: T): T =>
  isSame(before, after) ? before : after;

/** All of a post but these two belongs to its revision. */
const isSamePost = (one: PagePost, other: PagePost) =>
  one.revision === other.revision &&
  one.changedAt === other.changedAt &&
  isSame(one.outside, other.outside) &&
  isSame(one.mayBeOut, other.mayBeOut);

function keptPosts(
  before: PageCopy["posts"],
  after: PageCopy["posts"],
): PageCopy["posts"] {
  if (before === after) return before;
  let isOther = before.size !== after.size;
  const posts = new Map<string, PagePost>();
  for (const [id, post] of after) {
    const old = before.get(id);
    const same = old && isSamePost(old, post) ? old : post;
    isOther ||= same !== old;
    posts.set(id, same);
  }
  return isOther ? posts : before;
}

export function steadied(before: PageCopy | null, after: PageCopy): PageCopy {
  if (!before) return after;
  const me = kept(before.me, after.me);
  const [was, is] = [before.publication, after.publication];
  // What of it somebody sees goes by their role.
  const isSamePublication =
    me === before.me &&
    is.id === was.id &&
    is.revision === was.revision &&
    isSame(is.rules, was.rules);
  return {
    ...after,
    me,
    here: kept(before.here, after.here),
    publication: isSamePublication ? was : is,
    around: kept(before.around, after.around),
    posts: keptPosts(before.posts, after.posts),
  };
}
