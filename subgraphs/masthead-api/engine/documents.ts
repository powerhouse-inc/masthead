/**
 * The two documents of a channel, in the locked drive: finding, making,
 * changing and deleting them. Their ids are nobody's business. They aren't in
 * the publication, no answer has them, and a guess finds nothing.
 */
import {
  canonicalJson,
  setGrant,
  type Action,
  type Grant,
  type PHDocument,
} from "document-model";
import { problem } from "../errors.js";
import { datedAfter } from "../writes.js";
import {
  createDocument,
  forget,
  idOf,
  isOurs,
  isRemembered,
  NOT_IN_USE,
  remember,
  remembered,
  unmark,
} from "../permissions/create.js";
import { byId, existing, ifNotGone } from "../permissions/by-id.js";
import { documentsIn } from "../permissions/find.js";
import { freeNow, withOwnId } from "../permissions/own-id.js";
import { hangsOnlyUnder } from "../permissions/parents.js";
import {
  groupPolicy,
  serverOperations,
  type Policy,
} from "../permissions/policy.js";
import { isEnforcing, switchboard } from "../permissions/switchboard.js";
import { knownDrive, lockedDrive } from "./drive.js";
import { SYSTEM } from "./runtime.js";
import { OPERATIONS, type Connection, type Workflow } from "./workflows.js";

interface Kinds {
  connection: Connection;
  workflow: Workflow;
}
export type Kind = keyof Kinds;

const TYPES = {
  connection: "powerhouse/connection",
  workflow: "powerhouse/workflow",
} as const satisfies Record<Kind, string>;
const KINDS = Object.keys(TYPES) as Kind[];

/**
 * The Switchboard changes it, as it does a group, by the operations of this
 * kind. Masthead reads it: the engine asks the reactor, too, whether whoever
 * starts a workflow may read it. So not even an admin of the Switchboard can.
 */
function policyOf(operation: string[]): Policy {
  const { version, grants } = groupPolicy(switchboard().host.key);
  return {
    version,
    grants: [
      ...grants.map((grant): Grant =>
        grant.id === "server"
          ? {
              ...grant,
              capability: { can: "execute", scope: "global", operation },
            }
          : grant,
      ),
      {
        id: "masthead-read",
        description: "masthead-read",
        effect: "allow",
        principal: { address: SYSTEM },
        capability: { can: "read" },
      },
    ],
  };
}

/**
 * The operations that the document's policy allows the Switchboard. An earlier
 * version of Masthead may have used others. That says nothing against it: they
 * are allowed to nobody else.
 */
function operationsIn({ state }: PHDocument): string[] {
  try {
    return serverOperations({ version: 1, grants: state.auth.grants });
  } catch {
    return [];
  }
}

/** Allows the operations of this version on a document of an earlier one. */
export async function allowOperations(
  kind: Kind,
  document: PHDocument,
): Promise<void> {
  const operations = [...OPERATIONS[kind]];
  if (canonicalJson(operationsIn(document)) === canonicalJson(operations)) {
    return;
  }
  const { permissions, host } = switchboard();
  const { id } = document.header;
  // Kept for the Switchboard first, as when the document was made.
  for (const operation of operations) {
    await permissions.grantOperationPermission(
      id,
      operation,
      host.key,
      host.key,
    );
  }
  const grant = policyOf(operations).grants.find((one) => one.id === "server");
  if (grant && isEnforcing()) await apply(id, [setGrant({ grant })]);
}

const noteFor = (kind: Kind, channelId: string) => `${kind}:${channelId}`;

/** Whether the document is as we made it, and hangs in the locked drive only. */
async function isSound(
  document: PHDocument,
  kind: Kind,
  driveId: string,
): Promise<boolean> {
  return (
    document.header.documentType === TYPES[kind] &&
    (await isOurs(document, policyOf(operationsIn(document)), driveId)) &&
    (await hangsOnlyUnder(document.header.id, driveId))
  );
}

/** The channel's document, if it has one that nobody else can use. */
export async function findDocument<TKind extends Kind>(
  kind: TKind,
  channelId: string,
): Promise<Kinds[TKind] | undefined> {
  const id = await remembered(noteFor(kind, channelId));
  const document = id && (await byId(id));
  const driveId = await knownDrive();
  if (!document || !driveId || !(await isSound(document, kind, driveId))) {
    return undefined;
  }
  // The engine is only told the id, and looks for the document by itself.
  await freeNow(document.header.id);
  return document as Kinds[TKind];
}

/**
 * Refuses while one of the channel's documents, or their drive, only can't be
 * found. Call it before anything is changed: a workflow that can't be found
 * doesn't say whether something is going out, and one half would go or be
 * replaced without the other.
 */
export async function requireFindable(channelId: string): Promise<void> {
  const ids: (string | undefined)[] = [await knownDrive()];
  for (const kind of KINDS)
    ids.push(await remembered(noteFor(kind, channelId)));
  for (const id of ids) if (id) await ifNotGone(id);
}

/**
 * Refuses if the channel has a document that may be in use, though it can't be
 * used now. Whoever connects the channel hasn't asked to delete one.
 */
async function requireNone(kind: Kind, channelId: string): Promise<void> {
  const id = await remembered(noteFor(kind, channelId));
  if (!id || (await isRemembered(id, NOT_IN_USE))) return;
  if (!(await ifNotGone(id))) return;
  // Without its drive it looks wrong, too.
  const driveId = await knownDrive();
  if (driveId) await ifNotGone(driveId);
  throw problem(
    "CHANGED",
    "This channel's connection was changed past Masthead, so it can't be used, and nothing was changed now. Disconnect the channel, which deletes the connection, and connect it again.",
  );
}

/**
 * The id of the channel's document, which is made if there is none. What a crash
 * has left of an earlier one can't be finished, and is deleted.
 */
export async function needDocument(
  kind: Kind,
  channelId: string,
  beforeDeleting?: (id: string) => Promise<void>,
): Promise<string> {
  const driveId = await lockedDrive();
  const found = await findDocument(kind, channelId);
  if (found) {
    await forget(found.header.id, NOT_IN_USE);
    await allowOperations(kind, found);
    return found.header.id;
  }
  await requireNone(kind, channelId);
  await deleteDocument(kind, channelId, beforeDeleting);

  const type = TYPES[kind];
  const origin = {
    nonce: crypto.randomUUID(),
    createdAtUtcIso: new Date().toISOString(),
  };
  const id = await idOf(type, origin);
  // Before it exists, so that it is found again, whatever happens.
  await remember(id, NOT_IN_USE);
  await remember(id, noteFor(kind, channelId));
  const { state } = await switchboard().client.read.newDocument(type);
  const { global } = state as unknown as { global: object };
  await createDocument({
    origin,
    type,
    policy: policyOf([...OPERATIONS[kind]]),
    global: { ...global, driveId, channelId },
    driveId,
    listed: false,
  });
  await forget(id, NOT_IN_USE);
  return id;
}

/** Applies actions to one of the documents, all or none. */
export async function apply(id: string, actions: Action[]): Promise<void> {
  const { client } = switchboard();
  const document = await existing(id);
  const dated = datedAfter(document, actions);
  const handle = await withOwnId(() => client.write.execute(id, "main", dated));
  const { job } = await handle.readable;
  if (job.result?.allApplied) return;
  throw new Error(`A change of a ${document.header.documentType} was refused`);
}

/**
 * Deletes the channel's document. Does nothing if there is none. Only for a
 * channel that somebody disconnects or that is certainly gone, and for what
 * `requireNone` lets through.
 */
export async function deleteDocument(
  kind: Kind,
  channelId: string,
  before: (id: string) => Promise<void> = () => Promise.resolve(),
): Promise<void> {
  const note = noteFor(kind, channelId);
  const id = await remembered(note);
  if (!id) return;
  if (await ifNotGone(id)) {
    // So that this can be finished by whatever comes next.
    await remember(id, NOT_IN_USE);
    await before(id);
    await unmark(id);
    const { write } = switchboard().client;
    const remove = () => write.deleteDocument(id);
    const deleted = await withOwnId(remove, "written", id);
    await deleted.readable;
  }
  // Last, or a crash before it would leave the document behind for good.
  await forget(id, note);
  await forget(id, NOT_IN_USE);
}

/** The workflows of all channels. */
export async function allWorkflows(): Promise<Workflow[]> {
  const driveId = await knownDrive();
  if (!driveId) return [];
  const found: Workflow[] = [];
  for await (const document of documentsIn(driveId, TYPES.workflow)) {
    if (await isSound(document, "workflow", driveId)) {
      found.push(document as Workflow);
    }
  }
  return found;
}

/** Whether the channel has a document, also one that can't be used any more. */
export async function hasDocuments(channelId: string): Promise<boolean> {
  for (const kind of KINDS) {
    if (await remembered(noteFor(kind, channelId))) return true;
  }
  return false;
}
