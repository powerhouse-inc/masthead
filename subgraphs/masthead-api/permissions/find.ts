/**
 * The API's own look at drives and publications. It sees everything, so it is
 * for checks and never for showing something to a caller: see `access.ts`.
 */
import type { BaseSubgraph } from "@powerhousedao/reactor-api";
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import type { DocumentOf, PHDocument } from "document-model";
import { Post } from "../../../document-models/post/index.js";
import { Publication } from "../../../document-models/publication/index.js";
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

/** Below a parent, a search stops after a hundred and doesn't say so. */
const ALL = { cursor: "0", limit: 1_000_000 };

/** Every document that the search finds. */
export async function findAll(search: {
  type: string;
  parentId?: string;
}): Promise<PHDocument[]> {
  const found: PHDocument[] = [];
  const { read } = switchboard().client;
  let page = await read.find(
    search,
    undefined,
    search.parentId === undefined ? undefined : ALL,
  );
  for (;;) {
    found.push(...page.results);
    if (!page.next) return found;
    page = await page.next();
  }
}

/**
 * The publications on this Switchboard, or those of one drive. Only those that
 * this API has created for the drive they are in: a drive is open at first, and
 * anyone can put a document in it, also a real publication from elsewhere.
 */
export async function findPublications(
  driveId?: DriveId,
): Promise<PublicationDocument[]> {
  const found: PublicationDocument[] = [];
  const type = Publication.documentModel.global.id;
  // Not by its place: whoever fills a drive would make this slow.
  for (const document of await findAll({ type })) {
    if (
      Publication.utils.isDocumentOfType(document) &&
      (driveId === undefined || madeFor(document) === driveId) &&
      (await isInPlace(document))
    ) {
      found.push(document);
    }
  }
  return found;
}

async function isInPlace(publication: PublicationDocument): Promise<boolean> {
  const groups = groupsOf(publication.state.auth.grants);
  const driveId = madeFor(publication);
  if (!groups || !driveId) return false;
  const policy = publicationPolicy(switchboard().host.key, groups);
  if (!(await isOurs(publication, policy, driveId))) return false;
  return (await parentsOf(publication.header.id)).ids.includes(driveId);
}

const madeAt = ({ header }: PHDocument) => Date.parse(header.createdAtUtcIso);

/** The drive's publication, once it is set up. If there are two, the oldest. */
export const findPublication = async (
  driveId: DriveId,
): Promise<PublicationDocument | undefined> =>
  (await findPublications(driveId)).toSorted(
    (one, other) => madeAt(one) - madeAt(other),
  )[0];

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

/** What kind of document the id is, and whether it has a policy. */
export async function kindOf(
  driveId: DriveId,
): Promise<{ isDrive: boolean; hasPolicy: boolean }> {
  const { header, state } = await switchboard().client.read.get(driveId);
  return {
    isDrive: header.documentType === driveDocumentType,
    // Zero until somebody gives it one.
    hasPolicy: state.auth.version !== 0,
  };
}
