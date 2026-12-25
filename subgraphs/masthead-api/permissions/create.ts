/**
 * Creating documents that nobody but the people in their policy can ever
 * change, and telling them from documents that only look like it.
 */
import { addFile } from "@powerhousedao/shared/document-drive";
import {
  creationActions,
  setGrant,
  type Action,
  type PHDocument,
} from "document-model";
import { sameGrants, type Policy } from "./policy.js";
import { publicKeyOf, switchboard } from "./switchboard.js";

export interface NewDocument {
  type: string;
  /** Everyone who can open the drive sees it. */
  name: string;
  /** Whether the drive lists it as a file. */
  listed: boolean;
  policy: Policy;
  /** The document's first state, from its own reducer. */
  global?: object;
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
 * so what a crash leaves behind does no harm, and this can be called again.
 */
export async function createDocument({
  type,
  name,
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
  const document = await read.newDocument(type, { name });
  const { header, state } = document;
  const { protocolVersions } = header;
  if (!protocolVersions) throw new Error(`No protocol for a new ${type}`);
  // Binds the creator: nobody else can ever give the document a policy.
  header.sig.publicKey = publicKeyOf(key);
  state.auth = { ...policy, creator: key };
  if (global) Object.assign(state, { global });
  await closeBeforehand(header.id);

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

  const linked = await write.addRelationship(driveId, header.id, "child");
  applied(await linked.readable);
  if (listed) {
    const file = addFile({ id: header.id, name, documentType: type });
    applied(await (await write.execute(driveId, "main", [file])).readable);
  }
  return header.id;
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
function grantsAgain({ grants }: Policy): Action[] {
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
 * This is also the mark by which the API knows its own documents. Whoever can
 * create one can copy any field of ours, even with the Switchboard's signature.
 * But the Switchboard writes down who created a document through it, and only a
 * document without an owner that has a grant for the Switchboard's key is ours.
 */
export async function closeBeforehand(documentId: string): Promise<void> {
  const { permissions, host } = switchboard();
  await permissions.setDocumentProtection(documentId, true);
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

/** Whether the API has created the document, and its policy still holds. */
export async function isOurs(
  { header, state }: PHDocument,
  policy: Policy,
): Promise<boolean> {
  const { creator, grants } = state.auth;
  return (
    creator === switchboard().host.key &&
    sameGrants(grants, policy.grants) &&
    (await isMarked(header.id))
  );
}
