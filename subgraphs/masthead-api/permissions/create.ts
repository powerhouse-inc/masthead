/**
 * Creating documents that nobody but the people in their policy can ever
 * change, and telling them from documents that only look like it.
 */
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
import { byId, existing } from "./by-id.js";
import { parentsOf } from "./parents.js";
import {
  groupsOf,
  policiesOf,
  sameGrants,
  serverOperations,
  type Policy,
} from "./policy.js";
import { publicKeyOf, switchboard } from "./switchboard.js";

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
  /** The drive it is for. A drive is for itself. */
  driveId: string;
}

/** There is a document with the id already, and it can't be used. */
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

/**
 * Makes a document that has no place in a drive yet, and returns its id.
 *
 * The policy and the first state are part of the creation. The reactor judges
 * an action by the date its sender wrote on it, so a policy that came a moment
 * later would let in whatever is dated before it.
 */
export async function makeDocument({
  origin,
  type,
  policy,
  global,
  first = [],
  preferredEditor,
  driveId,
}: NewDocument): Promise<string> {
  const {
    client: { write },
    host: { key },
  } = switchboard();
  const { document, protocolVersions } = await draft(type, origin);
  const { header, state } = document;
  Object.assign(state, { global });
  if (madeFor(document) !== driveId) {
    throw new Error(`A new ${type} doesn't say which drive it is for`);
  }
  if (origin && (await write.isDocumentIdTaken(header.id))) {
    const taken = await byId(header.id);
    if (!taken || !(await isOurs(taken, policy, driveId))) {
      throw new NotOurs(`${header.id} is somebody else's, or half-made`);
    }
    return header.id;
  }
  // Binds the creator: nobody else can ever give the document a policy.
  header.sig.publicKey = publicKeyOf(key);
  if (preferredEditor) header.meta = { preferredEditor };
  state.auth = { ...policy, creator: key };
  await closeBeforehand(header.id, policy);
  const jobs = [
    creationActions(document, protocolVersions),
    grantsAgain(policy),
    ...(first.length > 0 ? [first] : []),
  ].map((actions, index) => ({
    key: String(index),
    documentId: header.id,
    scope: actions[0].scope,
    branch: "main",
    actions,
    dependsOn: index > 0 ? [String(index - 1)] : [],
  }));
  const batch = await write.executeBatch({ jobs });
  for (const receipt of Object.values(await batch.readable)) applied(receipt);
  await mark(header.id);
  return header.id;
}

/** Puts one of our documents in its drive, as far as it isn't there yet. */
export async function place(
  id: string,
  type: string,
  driveId: string,
  listed: boolean,
): Promise<void> {
  const { write } = switchboard().client;
  if (!(await parentsOf(id)).ids.includes(driveId)) {
    const linked = await write.addRelationship(driveId, id, "child");
    applied(await linked.readable);
  }
  if (!listed) return;
  const { nodes } = (await existing<DocumentDriveDocument>(driveId)).state
    .global;
  if (nodes.some((node) => node.id === id)) return;
  const file = addFile({ id, name: NAMES[type], documentType: type });
  applied(await (await write.execute(driveId, "main", [file])).readable);
}

/** A job counts as done although a reducer refused its actions. */
function applied({ job }: { job: { result?: { allApplied: boolean } } }) {
  if (!job.result?.allApplied) throw new Error("A new document is incomplete");
}

/**
 * For an action with an old date the reactor looks at a policy only if the
 * document has operations for it, and knows only the groups those name. So the
 * first grant of all, and the first for each group, are set once more.
 */
export function grantsAgain({ grants }: Policy): Action[] {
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
    ...serverOperations(policy),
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
 * Notes that the API has made the document, once it has. Whoever can create one
 * can copy any field of ours, even with the Switchboard's signature, protect it
 * and give it away to any address. But the tables say who gave each right, and
 * nobody else can give one as the Switchboard's key.
 */
export async function mark(documentId: string): Promise<void> {
  const { permissions, host } = switchboard();
  await permissions.grantPermission(documentId, host.key, "READ", host.key);
}

/** The ids of all documents with the mark, whatever has become of them. */
export async function allMarked(): Promise<string[]> {
  const { permissions, host } = switchboard();
  const own = host.key.toLowerCase();
  const rights = await permissions.getUserDocuments(own);
  return rights
    .filter(({ grantedBy }) => grantedBy === own)
    .map(({ documentId }) => documentId);
}

/** Takes the mark back, from a document that will be deleted. */
export async function unmark(documentId: string): Promise<void> {
  const { permissions, host } = switchboard();
  await permissions.revokePermission(documentId, host.key);
}

/** Whether the API has made the document, and nobody else has got it since. */
export async function isMarked(documentId: string): Promise<boolean> {
  const { permissions, host } = switchboard();
  const own = host.key.toLowerCase();
  const [access, grants] = await Promise.all([
    permissions.getDocumentProtection(documentId),
    permissions.getDocumentPermissions(documentId),
  ]);
  return (
    access.protected &&
    access.ownerAddress === own &&
    grants.some(
      ({ userAddress, grantedBy }) => userAddress === own && grantedBy === own,
    )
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
 * policy, or an earlier one for the same groups. Whether it hangs there, and only
 * there, is another question.
 */
export async function isOurs(
  document: PHDocument,
  policy: Policy,
  driveId: string,
): Promise<boolean> {
  const { creator, grants } = document.state.auth;
  const { key } = switchboard().host;
  const { documentType } = document.header;
  const counting = [
    policy,
    ...policiesOf(documentType, key, groupsOf(policy.grants)),
  ];
  return (
    madeFor(document) === driveId &&
    creator === key &&
    counting.some((one) => sameGrants(grants, one.grants)) &&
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
 * The ids of all documents for which another key has noted this. That was this
 * Switchboard with another key: people sign in with a wallet's address.
 */
export async function rememberedByOtherKeys(what: string): Promise<string[]> {
  const { permissions, host } = switchboard();
  const own = host.key.toLowerCase();
  const noted = await permissions.getUserDocuments(noteFor(what));
  return noted
    .filter(
      ({ grantedBy }) => grantedBy !== own && grantedBy.startsWith("did:key:"),
    )
    .map(({ documentId }) => documentId);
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
