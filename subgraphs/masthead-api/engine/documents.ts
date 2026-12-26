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
import { datedAfter } from "../writes.js";
import {
  createDocument,
  forget,
  idOf,
  isOurs,
  remember,
  remembered,
  unmark,
} from "../permissions/create.js";
import { findAll } from "../permissions/find.js";
import { hangsOnlyUnder } from "../permissions/parents.js";
import {
  groupPolicy,
  serverOperations,
  type Policy,
} from "../permissions/policy.js";
import { switchboard } from "../permissions/switchboard.js";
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
  if (grant) await apply(id, [setGrant({ grant })]);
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

/** Reads a document that may be gone. */
async function read(id: string): Promise<PHDocument | undefined> {
  return (await switchboard().client.read.getMany([id])).at(0);
}

/** The channel's document, if it has one that nobody else can use. */
export async function findDocument<TKind extends Kind>(
  kind: TKind,
  channelId: string,
): Promise<Kinds[TKind] | undefined> {
  const id = await remembered(noteFor(kind, channelId));
  const document = id && (await read(id));
  const driveId = await knownDrive();
  if (!document || !driveId || !(await isSound(document, kind, driveId))) {
    return undefined;
  }
  return document as Kinds[TKind];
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
    await allowOperations(kind, found);
    return found.header.id;
  }
  await deleteDocument(kind, channelId, beforeDeleting);

  const type = TYPES[kind];
  const origin = {
    nonce: crypto.randomUUID(),
    createdAtUtcIso: new Date().toISOString(),
  };
  const id = await idOf(type, origin);
  // Before it exists, so that it is found again, whatever happens.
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
  return id;
}

/** Applies actions to one of the documents, all or none. */
export async function apply(id: string, actions: Action[]): Promise<void> {
  const { client } = switchboard();
  const document = await client.read.get(id);
  const dated = datedAfter(document, actions);
  const handle = await client.write.execute(id, "main", dated);
  const { job } = await handle.readable;
  if (job.result?.allApplied) return;
  throw new Error(`A change of a ${document.header.documentType} was refused`);
}

/** Deletes the channel's document. Does nothing if there is none. */
export async function deleteDocument(
  kind: Kind,
  channelId: string,
  before: (id: string) => Promise<void> = () => Promise.resolve(),
): Promise<void> {
  const note = noteFor(kind, channelId);
  const id = await remembered(note);
  if (!id) return;
  if (await read(id)) {
    await before(id);
    await unmark(id);
    const deleted = await switchboard().client.write.deleteDocument(id);
    await deleted.readable;
  }
  // Last, or a crash before it would leave the document behind for good.
  await forget(id, note);
}

/** The workflows of all channels. */
export async function allWorkflows(): Promise<Workflow[]> {
  const driveId = await knownDrive();
  if (!driveId) return [];
  const found: Workflow[] = [];
  for (const document of await findAll(TYPES.workflow)) {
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

/** The channels for which `hasDocuments` is true. */
export async function channelsWithDocuments(): Promise<string[]> {
  const found = new Set<string>();
  for (const type of Object.values(TYPES)) {
    for (const { state } of await findAll(type)) {
      // Others have workflows here, too, and may write any channel in them.
      const { global } = state as Partial<Connection["state"]>;
      const { channelId } = global ?? {};
      if (channelId && (await hasDocuments(channelId))) found.add(channelId);
    }
  }
  return [...found];
}
