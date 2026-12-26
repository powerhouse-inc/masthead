/**
 * Getting to a post that a caller names: whether it is one of ours, who the
 * caller is there, and one change after another.
 */
import type { BaseSubgraph, Context } from "@powerhousedao/reactor-api";
import { ph, type DocumentOf } from "document-model";
import { Post } from "../../document-models/post/index.js";
import {
  lookTwice,
  publicationLock,
  readFor,
  requireCaller,
  requireDrive,
  requireMember,
  settle,
  type Member,
} from "./access.js";
import { isAnswer, problem } from "./errors.js";
import { withLock, withShared } from "./locks.js";
import { madeFor } from "./permissions/create.js";
import {
  driveOf,
  isPostOf,
  type DriveId,
  type PublicationDocument,
} from "./permissions/find.js";
import { switchboard } from "./permissions/switchboard.js";

export type PostDocument = DocumentOf<typeof Post>;

/** Who is asking, and with what. */
export interface Asking {
  request: Context;
  subgraph: BaseSubgraph;
}

/** A member at work on a post. */
export interface AtPost extends Member {
  post: PostDocument;
}

export const POST_ID = ph.OID({ required: true });

/** The same answer whether it isn't there, isn't a post, or isn't theirs. */
const notFound = () =>
  problem(
    "POST_NOT_FOUND",
    "This post isn't here, or you can't open it. Reload the page. If that doesn't help, ask an admin of the publication to add you.",
  );

/** The drive that the post says it was made for. Nothing is checked yet. */
async function driveNamedBy(postId: string): Promise<DriveId> {
  const [document] = await switchboard().client.read.getMany([postId]);
  const driveId = Post.utils.isDocumentOfType(document) && madeFor(document);
  if (!driveId) throw notFound();
  return driveId as DriveId;
}

/** Whoever can't open the drive learns nothing of what is in it. */
async function orNotFound<T>(check: Promise<T>): Promise<T> {
  try {
    return await check;
  } catch (error) {
    if (isAnswer(error) && error.extensions.code === "FORBIDDEN") {
      throw notFound();
    }
    throw error;
  }
}

/** A no to somebody without any business here takes that long, or twice that. */
const NO_MS = 50;

/**
 * The drive of the posts, for somebody who can open it. Before anything is
 * locked: whoever has no business here can't hold up others. They get the same
 * no after the same time whether there is such a post or not.
 */
async function requireDriveOf(
  { request, subgraph }: Asking,
  postIds: readonly string[],
): Promise<DriveId> {
  requireCaller(request, "work on this post");
  const start = performance.now();
  try {
    const [driveId, ...others] = new Set(
      await Promise.all(postIds.map(driveNamedBy)),
    );
    if (others.length > 0) throw notFound();
    await orNotFound(requireDrive(subgraph, request, driveId));
    return driveId;
  } catch (error) {
    const left = NO_MS - ((performance.now() - start) % NO_MS);
    await new Promise((go) => setTimeout(go, left));
    throw error;
  }
}

/**
 * The post, for a member of the publication that it was made for. Hold the
 * publication's lock, or share it: see `lookTwice`.
 */
export async function requirePost(
  { request, subgraph }: Asking,
  postId: string,
): Promise<AtPost> {
  requireCaller(request, "work on this post");
  const driveId = await driveNamedBy(postId);
  const member = await orNotFound(requireMember(subgraph, request, driveId));
  const post = await readFor(request, Post, postId);
  if (!post || !(await isPostOf(post, member.publication))) throw notFound();
  return { ...member, post };
}

/** The same for somebody who only reads it, and so holds no lock. */
export async function requirePostToRead(
  asking: Asking,
  postId: string,
): Promise<AtPost> {
  const driveId = await requireDriveOf(asking, [postId]);
  return lookTwice(driveId, () => requirePost(asking, postId));
}

/** The lock for everything that changes a post. */
export const postLock = (postId: string) => `post:${postId}`;

/**
 * Runs the task while nobody else changes the posts, and nobody the publication
 * or who is in it. With `publication`, nobody changes another of its posts
 * either, nor what only one of them can have.
 *
 * Whoever needs several locks takes the publication's first and then those of
 * the posts by their ids, so that no two wait for each other.
 */
export async function withPosts<T>(
  asking: Asking,
  postIds: readonly string[],
  alone: "posts" | "publication",
  task: (found: AtPost[]) => Promise<T>,
): Promise<T> {
  const driveId = await requireDriveOf(asking, postIds);
  await settle(driveId, alone === "publication");
  const run = [...new Set(postIds)].sort().reduceRight(
    (inner, id) => () => withLock(postLock(id), inner),
    async () =>
      task(await Promise.all(postIds.map((id) => requirePost(asking, id)))),
  );
  const hold = alone === "publication" ? withLock : withShared;
  return hold(publicationLock(driveId), run);
}

/** So many documents are read at once. */
const PAGE = 100;

/**
 * All posts of a publication, in the order in which they were made. It reads
 * every one of them, so it isn't for what people wait for often.
 */
export async function postsOf(
  publication: PublicationDocument,
): Promise<PostDocument[]> {
  const { read } = switchboard().client;
  const found: PostDocument[] = [];
  let cursor: string | undefined = "0";
  while (cursor !== undefined) {
    // `find` with a parent only looks at the first hundred, and doesn't say so.
    const page = await read.getOutgoingRelationshipEdges(
      driveOf(publication),
      "child",
      undefined,
      { cursor, limit: PAGE },
    );
    const ids = page.results.map(({ targetId }) => targetId);
    for (const document of await read.getMany(ids)) {
      if (
        Post.utils.isDocumentOfType(document) &&
        (await isPostOf(document, publication))
      ) {
        found.push(document);
      }
    }
    cursor = page.nextCursor;
  }
  return found;
}

/** What a post is like now, for an answer. */
export async function asItIs({ request }: Asking, postId: string) {
  const post = await readFor(request, Post, postId);
  if (!post) throw notFound();
  const { contentRevision, status, schedule } = post.state.global;
  const { lastModifiedAtUtcIso: changedAt } = post.header;
  // A new document may have none yet.
  const { global: revision = 0 } = post.header.revision;
  return { postId, revision, changedAt, contentRevision, status, schedule };
}

/** The same after a change that was made on this `contentRevision`. */
export const changed = async (
  asking: Asking,
  postId: string,
  madeOn: number,
) => ({ ...(await asItIs(asking, postId)), madeOn });
