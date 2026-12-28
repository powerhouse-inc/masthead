/**
 * One post for each time of a slot, and for each address on the blog. The posts
 * themselves say what they have. The table only tells which ones to look at, so
 * that nobody has to read them all: a post is noted before it gets something,
 * and what it has given up is forgotten at the next look.
 */
import type { GlobalStateOf } from "document-model";
import type { Post } from "../../document-models/post/index.js";
import { ifNotGone, requireCurrent } from "./permissions/by-id.js";
import { isPost } from "./permissions/find.js";
import type { PostsDB, PostTables } from "./post-tables.js";

type State = GlobalStateOf<typeof Post>;
type Kind = PostsDB["claims"]["kind"];

const HAS: Record<Kind, (post: State, value: string) => boolean> = {
  // In the archive it has none.
  slot: ({ schedule }, value) => schedule?.slotAt === value,
  // Also in the archive: it may come back from there.
  slug: ({ slug }, value) => slug === value,
};

export interface Claim {
  publicationId: string;
  kind: Kind;
  value: string;
  postId: string;
}

/**
 * Another post that has it, if there is one. Hold the publication's lock from
 * here until the post has got it. Those in `apart` are left out, and those that
 * don't `count`.
 */
export async function takenBy(
  db: PostTables,
  { publicationId, kind, value, postId }: Claim,
  apart: readonly string[] = [],
  counts: (post: State) => boolean = () => true,
): Promise<string | undefined> {
  const rows = await db
    .selectFrom("claims")
    .select("post_id")
    .where("publication_id", "=", publicationId)
    .where("kind", "=", kind)
    .where("value", "=", value)
    .execute();
  for (const { post_id: other } of rows) {
    if (other === postId || apart.includes(other)) continue;
    // One that only can't be found at the moment still has it.
    const post = await ifNotGone(other);
    if (post && isPost(post) && HAS[kind](post.state.global, value)) {
      if (counts(post.state.global)) return other;
      continue;
    }
    // It may be shown as it was before it got this. Refuses then.
    if (post) await requireCurrent(post);
    await db
      .deleteFrom("claims")
      .where("publication_id", "=", publicationId)
      .where("kind", "=", kind)
      .where("value", "=", value)
      .where("post_id", "=", other)
      .execute();
  }
  return undefined;
}

/** Notes that the post is about to get it. */
export async function note(db: PostTables, claim: Claim): Promise<void> {
  const { publicationId, kind, value, postId } = claim;
  await db
    .insertInto("claims")
    .values({ publication_id: publicationId, kind, value, post_id: postId })
    .onConflict((conflict) => conflict.doNothing())
    .execute();
}
