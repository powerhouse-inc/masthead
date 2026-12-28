/**
 * The API's own look at drives and publications. It sees everything, so it is
 * for checks and never for showing something to a caller: see `access.ts`.
 */
import type { BaseSubgraph } from "@powerhousedao/reactor-api";
import {
  groupDocumentType,
  type DocumentOf,
  type PHDocument,
} from "document-model";
import { Post } from "../../../document-models/post/index.js";
import { Publication } from "../../../document-models/publication/index.js";
import {
  publicationOfDrive,
  sharedIndex,
} from "../../../processors/post-index/queries.js";
import {
  byId,
  ifNotGone,
  inPages,
  isDeleted,
  requireCurrent,
} from "./by-id.js";
import {
  allRemembered,
  isMarked,
  isOurs,
  isRemembered,
  madeFor,
  remember,
  rememberedByOtherKeys,
} from "./create.js";
import { hangsOnlyUnder } from "./parents.js";
import { groupsOf, idsOf, policyOf, type Groups } from "./policy.js";
import { isEnforcing, switchboard } from "./switchboard.js";

export type PublicationDocument = DocumentOf<typeof Publication>;

/** A drive's own id, never a slug: grants and locks go by it. */
export type DriveId = Awaited<
  ReturnType<BaseSubgraph["resolveCanonicalDocumentId"]>
>;

const TYPE = Publication.documentModel.global.id;

/**
 * Whether it has this type, and content that whoever reads it may see. Nothing
 * more: until it is upgraded, a document from before a new version of its model
 * hasn't everything that the newest one looks for.
 */
const isOfType = ({ header, state }: PHDocument, type: string): boolean =>
  header.documentType === type && "global" in state;

export const isPublication = (
  document: PHDocument,
): document is PublicationDocument => isOfType(document, TYPE);

export type PostDocument = DocumentOf<typeof Post>;

export const isPost = (document: PHDocument): document is PostDocument =>
  isOfType(document, Post.documentModel.global.id);

/** What `remember` notes for every publication, once it is finished. */
const FINISHED = "publications";

/** The same, once more: to tell when somebody has taken that away. */
const MADE = "all-publications";

/** And under this, those of each drive: one, and any that were deleted. */
const ofDrive = (driveId: string) => `publication-of:${driveId}`;

/**
 * The last step of making a publication. Without it, nobody ever finds it. What
 * lets it be thrown away, which `beforeLast` takes back, has to be gone by then.
 */
export async function finish(
  publicationId: string,
  driveId: string,
  beforeLast: () => Promise<void>,
): Promise<void> {
  await remember(publicationId, ofDrive(driveId));
  await beforeLast();
  await remember(publicationId, MADE);
  await remember(publicationId, FINISHED);
}

export const isFinished = (publicationId: string): Promise<boolean> =>
  isRemembered(publicationId, FINISHED);

/** The ids of all finished publications, also of those that can't be found. */
export const finishedIds = (): Promise<string[]> => allRemembered(FINISHED);

/** Whether it was finished by this Switchboard, now or with an earlier key. */
export const isKnown = async (publicationId: string): Promise<boolean> =>
  (await isFinished(publicationId)) ||
  (await rememberedByOtherKeys(FINISHED)).has(publicationId);

/**
 * All publications on this Switchboard, a few at a time. The permission tables
 * name them, and not a search: anybody can create any number of documents that
 * look like one, of any size, and those are never loaded.
 */
export async function* findPublications(): AsyncGenerator<PublicationDocument> {
  for await (const document of inPages(await finishedIds())) {
    if (isPublication(document) && (await isInPlace(document))) yield document;
  }
}

/**
 * The publication that a drive was made for, once it is finished. Not by a look
 * at what hangs under the drive: with a new index of the links, their order is
 * a matter of chance, and the publication may be behind any number of posts.
 */
export async function findPublication(
  driveId: DriveId,
): Promise<PublicationDocument | undefined> {
  const indexed = await fromIndex(driveId);
  if (indexed) return indexed;
  // Also those that were deleted since, which it doesn't find.
  const ids = await allRemembered(ofDrive(driveId));
  if (ids.length === 0) return undefined;
  const { read } = switchboard().client;
  const { results } = await read.find({ ids, type: TYPE });
  for (const document of results) {
    const publication = await asPublicationOf(driveId, document);
    if (publication) return publication;
  }
  return undefined;
}

/**
 * The same by the index, if that names it. A row is only a hint, so whatever
 * doesn't hold up, or can't be read, is left to the note.
 */
async function fromIndex(
  driveId: DriveId,
): Promise<PublicationDocument | undefined> {
  try {
    const index = sharedIndex();
    const id = index && (await publicationOfDrive(index, driveId));
    const document = id && (await byId(id));
    return document ? await asPublicationOf(driveId, document) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether the drive's publication was made while the reactor enforced policies
 * and it doesn't now, or the other way round.
 */
export async function isOfOtherMode(driveId: DriveId): Promise<boolean> {
  for (const id of await allRemembered(ofDrive(driveId))) {
    const found = await byId(id, { scopes: ["auth"] });
    if (found && Boolean(found.state.auth.version) !== isEnforcing()) {
      return true;
    }
  }
  return false;
}

/** Whether the drive has a publication, usable or not, other than this one. */
export async function hasPublication(
  driveId: DriveId,
  besides: string,
): Promise<boolean> {
  for (const id of await allRemembered(ofDrive(driveId))) {
    if (id !== besides && !(await isDeleted(id))) return true;
  }
  return false;
}

/** The document, if it is the publication of this drive, and finished. */
const asPublicationOf = async (
  driveId: DriveId,
  document: PHDocument,
): Promise<PublicationDocument | undefined> =>
  isPublication(document) &&
  madeFor(document) === driveId &&
  (await isInPlace(document))
    ? document
    : undefined;

/** The ids of all that hangs under a drive, the first link first. */
export async function idsIn(driveId: DriveId): Promise<string[]> {
  const { relations } = switchboard();
  const ids: string[] = [];
  // `find` with a parent looks at the first hundred only, and doesn't say so.
  let cursor: string | undefined = "0";
  while (cursor !== undefined) {
    const paging = { cursor, limit: 100 };
    const page: Awaited<ReturnType<typeof relations.getOutgoing>> =
      await relations.getOutgoing(driveId, ["child"], paging);
    ids.push(...page.results.map(({ targetId }) => targetId));
    cursor = page.nextCursor;
  }
  return ids;
}

/**
 * What hangs under a drive of ours and has this type, a few at a time, the first
 * link first. That it hangs there says nothing of who has made it: `isPostOf`
 * does, for posts. `whenAbsent` is as in `inPages`, for ids of any type.
 */
export async function* documentsIn(
  driveId: DriveId,
  type: string,
  whenAbsent?: (id: string) => Promise<unknown>,
): AsyncGenerator<PHDocument> {
  const ids = await idsIn(driveId);
  for await (const document of inPages(ids, undefined, whenAbsent)) {
    if (document.header.documentType === type) yield document;
  }
}

/**
 * The publications that were made, and that `findPublications` leaves out because
 * they lack the note that they are finished. Nobody else notices that.
 */
export async function* withoutNote(): AsyncGenerator<PHDocument> {
  const finished = new Set(await allRemembered(FINISHED));
  const made = await allRemembered(MADE);
  yield* inPages(made.filter((id) => !finished.has(id)));
}

/** The other keys whose publications are still on this Switchboard. */
export async function formerKeys(): Promise<string[]> {
  const keys = new Set<string>();
  const ofOthers = await rememberedByOtherKeys(FINISHED);
  const view = { scopes: ["auth"] };
  for await (const { header, state } of inPages([...ofOthers.keys()], view)) {
    // Without a policy, only the tables have it, in lower case.
    const key = state.auth.creator ?? ofOthers.get(header.id);
    if (key) keys.add(key);
  }
  return [...keys];
}

/** Whether it is a finished publication of ours. */
export async function isInPlace(
  publication: PublicationDocument,
): Promise<boolean> {
  const groups = groupsOf(publication.state.auth.grants);
  const driveId = madeFor(publication);
  if (!groups || !driveId) return false;
  const policy = policyOf(TYPE, switchboard().host.key, groups);
  if (!(await isOurs(publication, policy, driveId))) return false;
  return isFinished(publication.header.id);
}

/** The drive of a publication that `findPublication` has found. */
export function driveOf(publication: PublicationDocument): DriveId {
  const driveId = madeFor(publication);
  if (!driveId) throw new Error("A publication names no drive");
  return driveId as DriveId;
}

/**
 * Whether the publication and its groups are still as they were made, and hang
 * under their drive only. Under another one, they would be open to its owner.
 * Refuses if that can't be told just now.
 */
export async function isIntact(
  publication: PublicationDocument,
): Promise<boolean> {
  const { host } = switchboard();
  const driveId = driveOf(publication);
  const policy = policyOf(groupDocumentType, host.key);
  const isGroup = async (id: string) => {
    const group = await ifNotGone(id);
    if (!group) return false;
    if (await isOurs(group, policy, driveId)) return true;
    await requireCurrent(group, ["auth", "global"]);
    return false;
  };
  const checks = await Promise.all([
    hangsOnlyUnder(publication.header.id, driveId),
    ...idsOf(groupsIn(publication)).flatMap((id) => [
      hangsOnlyUnder(id, driveId),
      isGroup(id),
    ]),
  ]);
  return checks.every(Boolean);
}

/**
 * Whether the API has made the post for this publication, and it hangs in its
 * drive only. Its place alone says nothing: a real post can be put anywhere.
 */
export async function isPostOf(
  post: PHDocument,
  publication: PublicationDocument,
): Promise<boolean> {
  const { id } = post.header;
  const driveId = driveOf(publication);
  return (
    isPost(post) &&
    post.state.global.publicationId === publication.header.id &&
    madeFor(post) === driveId &&
    (await isMarked(id)) &&
    (await hangsOnlyUnder(id, driveId))
  );
}

/** The groups of a publication. */
export function groupsIn(publication: PublicationDocument): Groups {
  const groups = groupsOf(publication.state.auth.grants);
  if (!groups) throw new Error("A publication's policy names no groups");
  return groups;
}
