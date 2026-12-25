/**
 * The API's own look at drives and publications. It sees everything, so it is
 * for checks and never for showing something to a caller: see `access.ts`.
 */
import type { BaseSubgraph } from "@powerhousedao/reactor-api";
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import type { DocumentOf, PHDocument } from "document-model";
import { Publication } from "../../../document-models/publication/index.js";
import { isOurs } from "./create.js";
import { groupsOf, publicationPolicy, type Groups } from "./policy.js";
import { switchboard } from "./switchboard.js";

export type PublicationDocument = DocumentOf<typeof Publication>;

/** A drive's own id, never a slug: grants and locks go by it. */
export type DriveId = Awaited<
  ReturnType<BaseSubgraph["resolveCanonicalDocumentId"]>
>;

/** Every document that the search finds. */
export async function findAll(search: {
  type: string;
  parentId?: string;
}): Promise<PHDocument[]> {
  const found: PHDocument[] = [];
  let page = await switchboard().client.read.find(search);
  for (;;) {
    found.push(...page.results);
    if (!page.next) return found;
    page = await page.next();
  }
}

/**
 * The publications in a drive, or on this Switchboard. Only those that this API
 * has created: while a drive is open, anyone can put one of their own in it.
 */
export async function findPublications(
  driveId?: DriveId,
): Promise<PublicationDocument[]> {
  const found: PublicationDocument[] = [];
  const { key } = switchboard().host;
  const type = Publication.documentModel.global.id;
  for (const document of await findAll({ type, parentId: driveId })) {
    const groups = groupsOf(document.state.auth.grants);
    if (
      groups &&
      Publication.utils.isDocumentOfType(document) &&
      (await isOurs(document, publicationPolicy(key, groups)))
    ) {
      found.push(document);
    }
  }
  return found;
}

/** The drive's publication, once it is set up. */
export const findPublication = async (
  driveId: DriveId,
): Promise<PublicationDocument | undefined> =>
  (await findPublications(driveId))[0];

/** The groups of a publication. */
export function groupsIn(publication: PublicationDocument): Groups {
  const groups = groupsOf(publication.state.auth.grants);
  if (!groups) throw new Error("A publication's policy names no groups");
  return groups;
}

/** Whether the id is that of a drive which can be a publication. */
export async function isDrive(driveId: DriveId): Promise<boolean> {
  const { header } = await switchboard().client.read.get(driveId);
  return header.documentType === driveDocumentType;
}

/** The drive that a document is in. */
export async function driveOf(
  documentId: string,
): Promise<DriveId | undefined> {
  const { read } = switchboard().client;
  const parents = await read.getIncomingRelationships(documentId, "child");
  return parents.results.find(
    ({ header }) => header.documentType === driveDocumentType,
  )?.header.id as DriveId | undefined;
}

/**
 * Whether the drive is protected. While it isn't, everyone who reaches the
 * Switchboard can put documents in it, and nothing in it may be used.
 */
export const driveIsClosed = async (driveId: DriveId): Promise<boolean> =>
  !(await switchboard().authorization.canRead(driveId, undefined));

/** Everyone who may change the drive itself, past this API. */
export async function writersOf(driveId: DriveId): Promise<string[]> {
  const snapshots = await switchboard().permissions.loadPermissionSnapshots([
    driveId,
  ]);
  const access = snapshots.get(driveId);
  if (!access) return [];
  const byGrant = [...access.grants].flatMap(([address, level]) =>
    level === "READ" ? [] : [address],
  );
  // A right to one operation counts even on a protected document.
  const byOperation = [...access.operationGrants.values()].flatMap(
    (addresses) => [...addresses],
  );
  return [...new Set([...byGrant, ...byOperation])];
}
