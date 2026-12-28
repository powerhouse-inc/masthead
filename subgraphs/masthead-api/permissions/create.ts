/**
 * Creating documents that nobody but the people in their policy can ever
 * change, and telling them from documents that only look like it.
 */
import type { WriteReceipt } from "@powerhousedao/reactor";
import {
  addFile,
  driveDocumentType,
  type DocumentDriveDocument,
} from "@powerhousedao/shared/document-drive";
import {
  AUTH_ACTION_TYPES,
  creationActions,
  deriveDocumentId,
  DOCUMENT_SCOPE_ACTION_TYPES,
  groupDocumentType,
  setGrant,
  type Action,
  type PHDocument,
} from "document-model";
import { Post } from "../../../document-models/post/index.js";
import { Publication } from "../../../document-models/publication/index.js";
import { byId, existing, operationsIn } from "./by-id.js";
import { isMarked, mark } from "./marks.js";
import { withOwnId } from "./own-id.js";
import { parentsOf } from "./parents.js";
import {
  allOperations,
  BASE_OPERATIONS,
  groupsOf,
  policiesOf,
  sameGrants,
  serverOperations,
  type Policy,
} from "./policy.js";
import { isEnforcing, publicKeyOf, switchboard } from "./switchboard.js";

export { allMarked, isMarked, mark, unmark } from "./marks.js";

/**
 * The names of our documents. Whoever reaches a document sees its name, also
 * where they may not read it, so none tells a title. A drive has no such name:
 * Connect then shows the one in its state, which only members can read.
 */
const NAMES: Record<string, string> = {
  [Post.documentModel.global.id]: "Post",
  [Publication.documentModel.global.id]: "Publication",
  [groupDocumentType]: "Group",
};

/**
 * What a document's id is made of, besides its type. An id can't be chosen, but
 * the same origin always gives the same one.
 */
export interface Origin {
  /** Random, and never used for anything else. */
  nonce: string;
  createdAtUtcIso: string;
}

export interface NewDocument {
  /** Give one, and keep it, to be able to repeat this after a crash. */
  origin?: Origin;
  type: string;
  policy: Policy;
  /** The document's first state, which names its drive: see `madeFor`. */
  global: object;
  /** Actions for right after the creation. */
  first?: Action[];
  /** The app that opens it. */
  preferredEditor?: string;
  /**
   * For the test of the permissions only: where the reactor lacks some of them,
   * it refuses parts of a new document, and that is what the test finds out.
   */
  isTest?: boolean;
  /** The drive it is for. A drive is for itself. */
  driveId: string;
}

/** A document isn't as Masthead makes it, so it can't be used. */
export class NotOurs extends Error {
  override name = "NotOurs";
}

/** A new document of the type, with the id that the origin gives. */
async function draft(type: string, origin?: Origin) {
  const { read } = switchboard().client;
  const document = await read.newDocument(type, { name: NAMES[type] });
  const { header } = document;
  const { protocolVersions } = header;
  if (!protocolVersions) throw new Error(`No protocol for a new ${type}`);
  if (origin) {
    header.createdAtUtcIso = origin.createdAtUtcIso;
    header.sig.nonce = origin.nonce;
    header.id = deriveDocumentId({
      documentType: type,
      ...origin,
      protocolVersions,
    });
  }
  return { document, protocolVersions };
}

/** The id that a document of this type and origin has, or will have. */
export const idOf = async (type: string, origin: Origin): Promise<string> =>
  (await draft(type, origin)).document.header.id;

/**
 * Creates a document in a drive and returns its id. The place in the drive comes
 * last. A document that isn't there doesn't count, so what a crash leaves behind
 * does no harm. Repeated with the same origin, this finishes what is there.
 */
export async function createDocument({
  listed,
  ...document
}: NewDocument & {
  /** Whether the drive lists it as a file, for Connect. We never go by that. */
  listed: boolean;
}): Promise<string> {
  const id = await makeDocument(document);
  await place(id, document.type, document.driveId, listed);
  return id;
}

/** Makes a document that has no place in a drive yet, and returns its id. */
export const makeDocument = async (document: NewDocument): Promise<string> =>
  (await makeDocuments([document]))[0];

/** A document that is there, but not finished yet. */
interface Unfinished {
  id: string;
  policy: Policy;
  creation: Action[];
  first: Action[];
  isTest?: boolean;
}

/**
 * Makes several documents that have no place in a drive yet, and returns their
 * ids. They are created all at once: whoever sees one can read the ids of others
 * in it, and those are taken by then.
 *
 * The policy and the first state are part of the creation. The reactor judges
 * an action by the date its sender wrote on it, so a policy that came a moment
 * later would let in whatever is dated before it.
 */
export async function makeDocuments(all: NewDocument[]): Promise<string[]> {
  const { write } = switchboard().client;
  const ids: string[] = [];
  const missing: Unfinished[] = [];
  for (const one of all) {
    const { isNew, ...document } = await prepare(one);
    ids.push(document.id);
    if (isNew) missing.push(document);
  }
  if (missing.length === 0) return ids;
  for (const { id, policy } of missing) await closeBeforehand(id, policy);
  const batch = await write.executeBatch({
    jobs: missing.map(({ id, creation }) => ({
      key: id,
      documentId: id,
      scope: "document",
      branch: "main",
      actions: creation,
      dependsOn: [],
    })),
  });
  for (const [id, receipt] of Object.entries(await batch.readable)) {
    applied(receipt, id);
  }
  // All of them are over when this is, also if one fails.
  const outcomes = await Promise.allSettled(missing.map(complete));
  for (const outcome of outcomes) {
    if (outcome.status === "rejected") throw outcome.reason;
  }
  return ids;
}

/** What it takes to create a document, unless it is there already. */
async function prepare({
  origin,
  type,
  policy,
  global,
  first = [],
  preferredEditor,
  isTest,
  driveId,
}: NewDocument): Promise<Unfinished & { isNew: boolean }> {
  const {
    client: { write },
    host: { key },
  } = switchboard();
  const { document, protocolVersions } = await draft(type, origin);
  const { header, state } = document;
  const { id } = header;
  Object.assign(state, { global });
  if (madeFor(document) !== driveId) {
    throw new Error(`A new ${type} doesn't say which drive it is for`);
  }
  const isNew = !(origin && (await write.isDocumentIdTaken(id)));
  if (!isNew) {
    const taken = await byId(id);
    if (!taken || !(await isOurs(taken, policy, driveId))) {
      throw new NotOurs(`${id} is somebody else's, or half-made`);
    }
  }
  // Binds the creator: nobody else can ever give the document a policy.
  header.sig.publicKey = publicKeyOf(key);
  if (preferredEditor) header.meta = { preferredEditor };
  if (isEnforcing()) state.auth = { ...policy, creator: key };
  const creation = creationActions(document, protocolVersions);
  return { id, policy, creation, first, isTest, isNew };
}

/**
 * Sends the rest, once the document exists. Until then its id would lead to
 * whoever has that as a slug, and the reactor would write there.
 */
async function complete(document: Unfinished): Promise<void> {
  const { id, policy, creation, first, isTest } = document;
  const { write } = switchboard().client;
  const grants = grantsAgain(policy);
  for (const actions of [grants, first]) {
    if (actions.length === 0) continue;
    const send = () => write.execute(id, "main", actions);
    const sent = await withOwnId(send, "written", id);
    applied(await sent.readable, id);
  }
  // Before the first grant, the reactor lets in whatever has an old date.
  if (!isTest) {
    await requireOnly(id, {
      document: creation.length,
      auth: grants.length,
      global: first.length,
    });
  }
  await mark(id);
}

/** Refuses a document that has another number of operations in some scope. */
async function requireOnly(
  id: string,
  expected: Record<string, number>,
): Promise<void> {
  const found = await operationsIn(id);
  for (const scope of Object.keys({ ...found, ...expected })) {
    if ((found[scope] ?? 0) === (expected[scope] ?? 0)) continue;
    throw new NotOurs(`${id} has other operations than Masthead's`);
  }
}

/**
 * Refuses documents of ours without an operation on their policy. Without one,
 * the reactor lets in whatever has an old date.
 */
export async function requireGrants(ids: string[]): Promise<void> {
  if (!isEnforcing()) return;
  for (const id of ids) {
    if ((await operationsIn(id)).auth > 0) continue;
    throw new NotOurs(`${id} has no operation on its policy`);
  }
}

/** Puts one of our documents in its drive, as far as it isn't there yet. */
export async function place(
  id: string,
  type: string,
  driveId: string,
  listed: boolean,
): Promise<void> {
  const { write } = switchboard().client;
  if (!(await parentsOf(id)).includes(driveId)) {
    const linked = await withOwnId(() =>
      write.addRelationship(driveId, id, "child"),
    );
    applied(await linked.readable, driveId);
  }
  if (!listed) return;
  const drive = await existing<DocumentDriveDocument>(driveId);
  // Somebody's can be of the other kind, which has no list: the link is enough.
  if (drive.header.documentType !== driveDocumentType) return;
  if (drive.state.global.nodes.some((node) => node.id === id)) return;
  const file = addFile({ id, name: NAMES[type], documentType: type });
  const added = await withOwnId(() => write.execute(driveId, "main", [file]));
  applied(await added.readable, driveId);
}

/**
 * Makes sure that a job has done all of it, and in this document. A job counts as
 * done although a reducer refused its actions.
 */
function applied({ job, documentId }: WriteReceipt, expected: string) {
  if (documentId !== expected) {
    throw new NotOurs(`What was for ${expected} went to ${documentId}`);
  }
  if (!job.result?.allApplied) throw new Error("A new document is incomplete");
}

/**
 * For an action with an old date the reactor looks at a policy only if the
 * document has operations for it, and knows only the groups those name. So the
 * first grant of all, and the first for each group, are set once more.
 */
export function grantsAgain({ grants }: Policy): Action[] {
  if (!isEnforcing()) return [];
  const named = new Set<string>();
  return grants
    .filter(({ principal }, index) => {
      if (!("group" in principal)) return index === 0;
      if (named.has(principal.group)) return false;
      named.add(principal.group);
      return true;
    })
    .map((grant) => setGrant({ grant }));
}

// ── which documents are ours ──────────────────────────────────────────────

/**
 * Shuts every door to a document before it exists: the Switchboard signs what
 * reaches it unsigned, so nobody may write to it directly. It belongs to the
 * Switchboard's key, with which nobody can sign in.
 *
 * A right to write to the drive, or to anything above it, reaches the document,
 * too. But where single people have a right to an operation, nobody else may run
 * it, whatever they inherit. So everything that the policy lets the Switchboard
 * do is reserved for its key.
 *
 * All but one thing. Powerhouse's `deleteDocument` (6.3.9) names no operation
 * and asks only for a right to write, which only an admin of the Switchboard can
 * give. The policy could forbid it, but then those admins couldn't delete
 * anything either: the reactor sees the same signature. Whoever deletes a
 * document that way gains no right. A post is gone, and can't be published.
 * Without one of its groups, a publication stands still, and without the
 * publication, its drive is none any more. See `deleted.test.ts`.
 */
async function closeBeforehand(
  documentId: string,
  policy: Policy,
): Promise<void> {
  const { permissions, host } = switchboard();
  await permissions.setDocumentProtection(documentId, true);
  await permissions.setDocumentOwner(documentId, host.key);
  await reserve(documentId, policy);
}

/** Keeps what the policy lets the Switchboard do for its key alone. */
export async function reserve(
  documentId: string,
  policy: Policy,
): Promise<void> {
  const { permissions, host } = switchboard();
  const operations = [
    // Without a policy, nothing but the tables refuses what people do past the
    // API, whatever rights to the drive they have.
    ...(isEnforcing()
      ? serverOperations(policy)
      : [...allOperations(policy), ...BASE_OPERATIONS]),
    ...AUTH_ACTION_TYPES,
    ...DOCUMENT_SCOPE_ACTION_TYPES,
  ];
  await Promise.all(
    operations.map((type) =>
      permissions.grantOperationPermission(
        documentId,
        type,
        host.key,
        host.key,
      ),
    ),
  );
}

/**
 * The drive that a document was made for. It is in the first state, which the
 * Switchboard has signed, and no operation changes it.
 */
export function madeFor({ header, state }: PHDocument): string | undefined {
  const { global = {} } = state as {
    global?: { driveId?: string | null; description?: string };
  };
  switch (header.documentType) {
    case driveDocumentType:
      return header.id;
    case groupDocumentType:
      // The model of a group is the Switchboard's and has no field for it.
      return global.description;
    default:
      return global.driveId ?? undefined;
  }
}

/**
 * Whether the API has made the document for this drive, and it still has this
 * policy, or an earlier one for the same groups; or none, where none counts. Whether it hangs there, and only
 * there, is another question.
 */
export async function isOurs(
  document: PHDocument,
  policy: Policy,
  driveId: string,
): Promise<boolean> {
  const { creator, grants, version } = document.state.auth;
  const { key } = switchboard().host;
  const { documentType } = document.header;
  const counting = [
    policy,
    ...policiesOf(documentType, key, groupsOf(policy.grants)),
  ];
  return (
    madeFor(document) === driveId &&
    (isEnforcing()
      ? creator === key &&
        counting.some((one) => sameGrants(grants, one.grants))
      : !version) &&
    (await isMarked(document.header.id))
  );
}

// ── finding a document of ours again without a search ─────────────────────

/** A right for nobody: no address looks like this, so nobody can sign in. */
const noteFor = (what: string) => `masthead:${what}`;

/**
 * Remembers which document this is. With some of the reactor's flags off, it
 * hides our documents from everyone, and a search would find nothing.
 */
export async function remember(
  documentId: string,
  what: string,
): Promise<void> {
  const { permissions, host } = switchboard();
  const note = noteFor(what);
  await permissions.grantPermission(documentId, note, "READ", host.key);
}

/**
 * What says for certain that nobody uses a document: it isn't finished yet, or is
 * about to be deleted. It is noted before anything else and taken away before
 * anybody can use the document. Without it, Masthead deletes nothing of its own
 * by itself, whatever looks wrong: see `ifNotGone` for what is certainly gone.
 */
export const NOT_IN_USE = "not-in-use";

/** The ids of all documents that `remember` has noted for this. */
export async function allRemembered(what: string): Promise<string[]> {
  const { permissions, host } = switchboard();
  const own = host.key.toLowerCase();
  const noted = await permissions.getUserDocuments(noteFor(what));
  // Anybody can give anybody a right to a document of theirs.
  return noted
    .filter(({ grantedBy }) => grantedBy === own)
    .map(({ documentId }) => documentId);
}

/**
 * The ids of all documents for which another key has noted this, with that key.
 * It was this Switchboard's: people sign in with a wallet's address.
 */
export async function rememberedByOtherKeys(
  what: string,
): Promise<Map<string, string>> {
  const { permissions, host } = switchboard();
  const own = host.key.toLowerCase();
  const noted = await permissions.getUserDocuments(noteFor(what));
  return new Map(
    noted
      .filter(
        ({ grantedBy }) =>
          grantedBy !== own && grantedBy.startsWith("did:key:"),
      )
      .map(({ documentId, grantedBy }) => [documentId, grantedBy]),
  );
}

/** Whether `remember` has noted this for the document. */
export async function isRemembered(
  documentId: string,
  what: string,
): Promise<boolean> {
  const { permissions, host } = switchboard();
  const own = host.key.toLowerCase();
  const note = noteFor(what).toLowerCase();
  const notes = await permissions.getDocumentPermissions(documentId);
  return notes.some(
    ({ userAddress, grantedBy }) => userAddress === note && grantedBy === own,
  );
}

/** The id of the document that `remember` has noted for this. */
export const remembered = async (what: string): Promise<string | undefined> =>
  (await allRemembered(what)).at(0);

export async function forget(documentId: string, what: string): Promise<void> {
  const { permissions } = switchboard();
  await permissions.revokePermission(documentId, noteFor(what));
}
