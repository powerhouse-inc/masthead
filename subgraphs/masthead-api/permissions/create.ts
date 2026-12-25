/**
 * Creating documents that nobody but the people in their policy can ever
 * change, and telling them from documents that only look like it.
 */
import {
  addFile,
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
import { parentsOf } from "./parents.js";
import { sameGrants, serverOperations, type Policy } from "./policy.js";
import { publicKeyOf, switchboard } from "./switchboard.js";

/**
 * The names of our documents. Whoever can open a drive sees them, and so do
 * workflows, which ask nobody: so they never tell a title or a name.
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
  /** Whether the drive lists it as a file, for Connect. We never go by that. */
  listed: boolean;
  policy: Policy;
  /** The document's first state, which names its drive: see `madeFor`. */
  global: object;
  /** Actions for right after the creation. */
  first?: Action[];
  driveId: string;
}

/**
 * Creates a document in a drive and returns its id.
 *
 * The policy and the first state are part of the creation. The reactor judges
 * an action by the date its sender wrote on it, so a policy that came a moment
 * later would let in whatever is dated before it.
 *
 * The place in the drive comes last. A document that isn't there doesn't count,
 * so what a crash leaves behind does no harm. Repeated with the same origin,
 * this finishes what is there.
 */
export async function createDocument({
  origin,
  type,
  listed,
  policy,
  global,
  first = [],
  driveId,
}: NewDocument): Promise<string> {
  const {
    client: { read, write },
    host: { key },
  } = switchboard();
  const document = await read.newDocument(type, { name: NAMES[type] });
  const { header, state } = document;
  const { protocolVersions } = header;
  if (!protocolVersions) throw new Error(`No protocol for a new ${type}`);
  Object.assign(state, { global });
  if (madeFor(document) !== driveId) {
    throw new Error(`A new ${type} doesn't say which drive it is for`);
  }
  if (origin) {
    header.createdAtUtcIso = origin.createdAtUtcIso;
    header.sig.nonce = origin.nonce;
    header.id = deriveDocumentId({
      documentType: type,
      ...origin,
      protocolVersions,
    });
  }
  if (origin && (await write.isDocumentIdTaken(header.id))) {
    if (!(await isOurs(await read.get(header.id), policy, driveId))) {
      throw new Error(`Somebody else has made ${header.id}`);
    }
  } else {
    // Binds the creator: nobody else can ever give the document a policy.
    header.sig.publicKey = publicKeyOf(key);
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
  }
  await place(document, driveId, listed);
  return header.id;
}

/** Puts one of our documents in its drive, as far as it isn't there yet. */
export async function place(
  { header: { id, documentType } }: PHDocument,
  driveId: string,
  listed: boolean,
): Promise<void> {
  const { read, write } = switchboard().client;
  if (!(await parentsOf(id)).ids.includes(driveId)) {
    const linked = await write.addRelationship(driveId, id, "child");
    applied(await linked.readable);
  }
  if (!listed) return;
  const { nodes } = (await read.get<DocumentDriveDocument>(driveId)).state
    .global;
  if (nodes.some((node) => node.id === id)) return;
  const file = addFile({ id, name: NAMES[documentType], documentType });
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
 * reaches it unsigned, so nobody may write to it directly.
 *
 * A right to write to the drive, or to anything above it, reaches the document,
 * too. But where single people have a right to an operation, nobody else may run
 * it, whatever they inherit. So everything that the policy lets the Switchboard
 * do is reserved for its key, with which nobody can sign in.
 */
export async function closeBeforehand(
  documentId: string,
  policy?: Policy,
): Promise<void> {
  const { permissions, host } = switchboard();
  await permissions.setDocumentProtection(documentId, true);
  const operations = [
    ...(policy ? serverOperations(policy) : []),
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
 * Notes that the API has created the document, once it has. Whoever can create
 * one can copy any field of ours, even with the Switchboard's signature. But
 * the Switchboard writes down who created a document through it, and only a
 * document without an owner that has a grant for the Switchboard's key is ours.
 */
export async function mark(documentId: string): Promise<void> {
  const { permissions, host } = switchboard();
  await permissions.grantPermission(documentId, host.key, "READ", host.key);
}

/** Whether the API has created the document. */
export async function isMarked(documentId: string): Promise<boolean> {
  const { permissions, host } = switchboard();
  const snapshots = await permissions.loadPermissionSnapshots([documentId]);
  const access = snapshots.get(documentId);
  return (
    access !== undefined &&
    access.isProtected &&
    access.ownerAddress === null &&
    access.grantLevel(host.key) !== null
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
  // The model of a group is the Switchboard's and has no other field for it.
  const driveId =
    header.documentType === groupDocumentType
      ? global.description
      : global.driveId;
  return driveId ?? undefined;
}

/**
 * Whether the API has created the document for this drive, and its policy still
 * holds. Whether it hangs there, and only there, is another question.
 */
export async function isOurs(
  document: PHDocument,
  policy: Policy,
  driveId: string,
): Promise<boolean> {
  const { creator, grants } = document.state.auth;
  return (
    madeFor(document) === driveId &&
    creator === switchboard().host.key &&
    sameGrants(grants, policy.grants) &&
    (await isMarked(document.header.id))
  );
}
