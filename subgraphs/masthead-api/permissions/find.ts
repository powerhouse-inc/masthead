/**
 * The API's own look at drives and publications. It sees everything, so it is
 * for checks and never for showing something to a caller: see `access.ts`.
 */
import type { BaseSubgraph } from "@powerhousedao/reactor-api";
import type { DocumentOf, PHDocument } from "document-model";
import { Post } from "../../../document-models/post/index.js";
import { Publication } from "../../../document-models/publication/index.js";
import {
  publicationOfDrive,
  sharedIndex,
} from "../../../processors/post-index/queries.js";
import { isMarked, isOurs, madeFor } from "./create.js";
import { hangsOnlyUnder, parentsOf } from "./parents.js";
import {
  groupPolicy,
  groupsOf,
  publicationPolicy,
  type Groups,
} from "./policy.js";
import { switchboard } from "./switchboard.js";

export type PublicationDocument = DocumentOf<typeof Publication>;

/** A drive's own id, never a slug: grants and locks go by it. */
export type DriveId = Awaited<
  ReturnType<BaseSubgraph["resolveCanonicalDocumentId"]>
>;

/** Every document of a type on this Switchboard. */
export async function findAll(type: string): Promise<PHDocument[]> {
  const found: PHDocument[] = [];
  let page = await switchboard().client.read.find({ type });
  for (;;) {
    found.push(...page.results);
    if (!page.next) return found;
    page = await page.next();
  }
}

const TYPE = Publication.documentModel.global.id;

/**
 * All publications on this Switchboard. Only those that this API has made and
 * finished: anybody can create a document that looks like one.
 */
export async function findPublications(): Promise<PublicationDocument[]> {
  const found: PublicationDocument[] = [];
  for (const document of await findAll(TYPE)) {
    if (Publication.utils.isDocumentOfType(document)) {
      if (await isInPlace(document)) found.push(document);
    }
  }
  return found;
}

/**
 * What comes first in every drive of a publication: its three groups, and then
 * the publication. Nobody else could ever put anything in it, so there is no
 * need to look at its posts.
 */
const FIRST = { cursor: "0", limit: 4 };

/** The publication that a drive was made for, once it is finished. */
export async function findPublication(
  driveId: DriveId,
): Promise<PublicationDocument | undefined> {
  const indexed = await fromIndex(driveId);
  if (indexed) return indexed;
  const { read } = switchboard().client;
  const search = { type: TYPE, parentId: driveId };
  const { results } = await read.find(search, undefined, FIRST);
  for (const document of results) {
    if (
      Publication.utils.isDocumentOfType(document) &&
      (await isPublicationOf(document, driveId))
    ) {
      return document;
    }
  }
  return undefined;
}

/**
 * The same without a search, if the index names it. A row is only a hint, so
 * whatever doesn't hold up, or can't be read, is left to the search.
 */
async function fromIndex(
  driveId: DriveId,
): Promise<PublicationDocument | undefined> {
  try {
    const index = sharedIndex();
    const id = index && (await publicationOfDrive(index, driveId));
    if (!id) return undefined;
    const document = await switchboard().client.read.get(id);
    return Publication.utils.isDocumentOfType(document) &&
      (await isPublicationOf(document, driveId))
      ? document
      : undefined;
  } catch {
    return undefined;
  }
}

/** Whether it was made for this drive, and is finished. */
async function isPublicationOf(
  publication: PublicationDocument,
  driveId: DriveId,
): Promise<boolean> {
  return madeFor(publication) === driveId && (await isInPlace(publication));
}

async function isInPlace(publication: PublicationDocument): Promise<boolean> {
  const groups = groupsOf(publication.state.auth.grants);
  const driveId = madeFor(publication);
  if (!groups || !driveId) return false;
  const policy = publicationPolicy(switchboard().host.key, groups);
  if (!(await isOurs(publication, policy, driveId))) return false;
  return (await parentsOf(publication.header.id)).ids.includes(driveId);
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
 */
export async function isIntact(
  publication: PublicationDocument,
): Promise<boolean> {
  const { client, host } = switchboard();
  const driveId = driveOf(publication);
  const policy = groupPolicy(host.key);
  const checks = await Promise.all([
    hangsOnlyUnder(publication.header.id, driveId),
    ...Object.values(groupsIn(publication)).flatMap((id) => [
      hangsOnlyUnder(id, driveId),
      client.read.get(id).then((group) => isOurs(group, policy, driveId)),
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
    Post.utils.isDocumentOfType(post) &&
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
