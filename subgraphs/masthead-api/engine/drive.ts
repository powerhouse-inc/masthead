/**
 * The drive with the connections and workflows of all channels. Whoever may
 * read a workflow may start it, so nobody but Masthead itself gets in: no
 * member, no stranger. Only an admin of the Switchboard could open it, by hand.
 */
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import { withLock } from "../locks.js";
import {
  idOf,
  makeDocument,
  remember,
  remembered,
} from "../permissions/create.js";
import {
  closeAgain,
  readersOf,
  stateOf,
  writersOf,
} from "../permissions/drive.js";
import type { DriveId } from "../permissions/find.js";
import { policyOf } from "../permissions/policy.js";
import { switchboard } from "../permissions/switchboard.js";
import { SYSTEM } from "./runtime.js";

const NAME = "masthead-channels";

/** A note of `remember`'s, which is a right for nobody. */
const isNote = (address: string) => address.startsWith("masthead:");

/** Whether only Masthead gets in. */
export async function isLocked(driveId: DriveId): Promise<boolean> {
  if ((await stateOf(driveId)) !== "closed") return false;
  const readers = [...(await readersOf(driveId))].filter(
    (address) => !isNote(address),
  );
  const people = new Set([...readers, ...(await writersOf(driveId))]);
  return people.size === 1 && people.has(SYSTEM);
}

/** Shuts the drive to everyone but Masthead, whoever has opened it. */
async function lock(driveId: DriveId): Promise<void> {
  const { permissions, host } = switchboard();
  await closeAgain(driveId, isNote);
  await permissions.grantPermission(driveId, SYSTEM, "WRITE", host.key);
  if (await isLocked(driveId)) return;
  // `closeAgain` can't undo a link from another drive.
  throw new Error(
    `Drive ${driveId}, with Masthead's connections, hangs under another one. Only an admin of the Switchboard can have done that, and has to undo it`,
  );
}

/** The drive's id, if it was ever made. */
export const knownDrive = () =>
  remembered(NAME) as Promise<DriveId | undefined>;

/**
 * The drive, which is made the first time, and is locked when this returns. It
 * is shut before it exists, like every drive of Masthead's.
 */
export const lockedDrive = (): Promise<DriveId> =>
  withLock(NAME, async () => {
    const known = await knownDrive();
    if (known) {
      if (!(await isLocked(known))) await lock(known);
      return known;
    }
    const origin = {
      nonce: crypto.randomUUID(),
      createdAtUtcIso: new Date().toISOString(),
    };
    const driveId = (await makeDocument({
      origin,
      type: driveDocumentType,
      policy: policyOf(driveDocumentType, switchboard().host.key),
      global: { name: NAME, icon: null, nodes: [] },
      driveId: await idOf(driveDocumentType, origin),
    })) as DriveId;
    await lock(driveId);
    await remember(driveId, NAME);
    return driveId;
  });
