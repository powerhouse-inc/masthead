/**
 * The drive of a publication, which the API has made. Its policy lets nobody but
 * the Switchboard change it, the tables say the same, and it hangs under
 * nothing. Only an admin of the Switchboard could undo that, by hand: this
 * notices it, and closes the drive again.
 *
 * Without the reactor's enforcement, a publication can also be in a drive that
 * somebody made. That one stays theirs: Masthead never deletes or renames it,
 * and its owner and everyone with a right to it keep that. Only strangers are
 * kept out, from the end of the set-up: see `closeToStrangers`.
 */
import {
  setDriveIcon,
  setDriveName,
  type DocumentDriveDocument,
} from "@powerhousedao/shared/document-drive";
import type { Action } from "document-model";
import { logFailure, problem } from "../errors.js";
import { existing } from "./by-id.js";
import { isRemembered, mark, remember } from "./create.js";
import type { DriveId } from "./find.js";
import { ICON } from "./icon.js";
import { withOwnId } from "./own-id.js";
import { hangsUnderOthers } from "./parents.js";
import { switchboard } from "./switchboard.js";

/**
 * What people may do with the drive, from the database and not from a cache. The
 * rights of the Switchboard's own key aren't theirs.
 */
async function accessTo(driveId: DriveId) {
  const { permissions, host } = switchboard();
  const own = host.key.toLowerCase();
  const access = await permissions.loadPermissionSnapshots([driveId]);
  const found = access.get(driveId);
  if (!found) throw new Error("The Switchboard doesn't answer for a drive");
  return {
    isProtected: found.isProtected,
    isOwned: found.ownerAddress === own,
    hasOwner: found.ownerAddress !== null,
    grants: [...found.grants].filter(([address]) => address !== own),
    /** Rights to single operations, which count even on a protected drive. */
    operations: [...found.operationGrants].flatMap(([operation, addresses]) =>
      [...addresses]
        .filter((address) => address !== own)
        .map((address) => ({ operation, address })),
    ),
  };
}

const SOMEBODYS = "somebodys-drive";

/** Whether somebody made the drive, and not Masthead. */
export const isSomebodys = (driveId: DriveId): Promise<boolean> =>
  isRemembered(driveId, SOMEBODYS);

/** Takes in a drive that somebody made. What it has of its own, it keeps. */
export async function takeIn(driveId: DriveId, name: string): Promise<void> {
  await remember(driveId, SOMEBODYS);
  const { header, state } = await existing<DocumentDriveDocument>(driveId);
  const { global } = state;
  const actions: Action[] = [];
  if (!global.icon?.trim()) actions.push(setDriveIcon({ icon: ICON }));
  // One of the two kinds of drives has its name in the header only.
  if (!global.name.trim() && !header.name.trim())
    actions.push(setDriveName({ name }));
  if (actions.length === 0) return;
  const { write } = switchboard().client;
  await (
    await withOwnId(() => write.execute(driveId, "main", actions))
  ).readable;
}

/**
 * Closes a drive that somebody made to everyone without a right to it. While it
 * is open, anybody can delete it with all that is in it. If it has no owner,
 * whoever sets up the publication gets to manage it, before it is closed: their
 * Connect is syncing it, and doesn't start again once it was refused.
 */
export async function closeToStrangers(
  driveId: DriveId,
  founder: string,
): Promise<void> {
  const { isProtected, hasOwner } = await accessTo(driveId);
  if (isProtected) return;
  const { permissions, host } = switchboard();
  if (!hasOwner) {
    await permissions.grantPermission(driveId, founder, "ADMIN", host.key);
  }
  await permissions.setDocumentProtection(driveId, true);
}

/** Lets a member read the drive, and so what is in it. */
export async function letIn(
  driveId: DriveId,
  person: string,
  by: string,
): Promise<void> {
  // This would replace a right to do more, which is theirs in their own drive.
  if ((await isSomebodys(driveId)) && (await readersOf(driveId)).has(person)) {
    return;
  }
  const { permissions } = switchboard();
  await permissions.grantPermission(driveId, person, "READ", by);
}

/** `open`: others than Masthead let people in. `linked`: rights reach it. */
export type DriveState = "closed" | "open" | "linked";

/** Whether Masthead alone decides who gets into the drive. */
export async function stateOf(driveId: DriveId): Promise<DriveState> {
  if (await isSomebodys(driveId)) return "closed";
  if (await hangsUnderOthers(driveId)) return "linked";
  const { isProtected, isOwned } = await accessTo(driveId);
  return isProtected && isOwned ? "closed" : "open";
}

/** While a drive isn't closed, nothing in it may be used. */
export const driveIsClosed = async (driveId: DriveId): Promise<boolean> =>
  (await stateOf(driveId)) === "closed";

export const linkedProblem = () =>
  problem(
    "DRIVE_LINKED",
    "Parts of this publication were changed past Masthead, or hang under another drive as well, so whoever may change that one could change them. Only whoever runs this Switchboard can have done that. Ask them to undo it.",
  );

/**
 * Closes a drive of ours that an admin of the Switchboard has opened. Nobody
 * keeps more than a right to read it, and that only if `keeps` says so. If it
 * hangs under another one, that is for them to undo.
 */
export async function closeAgain(
  driveId: DriveId,
  keeps: (address: string) => boolean,
): Promise<void> {
  if (await isSomebodys(driveId)) return;
  const { permissions, host } = switchboard();
  try {
    await permissions.setDocumentProtection(driveId, true);
    await permissions.setDocumentOwner(driveId, host.key);
    // Giving the drive away has taken this, too.
    await mark(driveId);
    await limitToReading(driveId, keeps);
    if ((await stateOf(driveId)) === "open") {
      throw new Error("it is still open");
    }
  } catch (error) {
    logFailure(`Drive ${driveId} couldn't be closed`, error);
    throw problem(
      "NOT_PROTECTED",
      "The drive couldn't be protected. Try again in a moment.",
    );
  }
}

/** Gives the drive its publication's new name, which Connect shows. */
export async function renameDrive(
  driveId: DriveId,
  name: string,
): Promise<void> {
  if (await isSomebodys(driveId)) return;
  const { write } = switchboard().client;
  try {
    const action = setDriveName({ name });
    const renamed = await withOwnId(() =>
      write.execute(driveId, "main", [action]),
    );
    await renamed.readable;
  } catch (error) {
    // The publication has its new name, and that is the one that counts.
    logFailure(`Drive ${driveId} couldn't be renamed`, error);
  }
}

/** Enough, unless somebody gives rights away faster than they are taken. */
const ROUNDS = 10;

/**
 * Takes away every right to the drive but that to read it, and that too from
 * whomever `keeps` doesn't name. An admin of the drive can go on giving rights
 * away until their own is gone, so this looks again until nothing is left.
 */
export async function limitToReading(
  driveId: DriveId,
  keeps: (address: string) => boolean,
): Promise<void> {
  if (await isSomebodys(driveId)) return;
  const { permissions, host } = switchboard();
  for (let round = 0; round < ROUNDS; round++) {
    const { grants, operations } = await accessTo(driveId);
    const excess = grants.filter(
      ([address, level]) => level !== "READ" || !keeps(address),
    );
    if (excess.length === 0 && operations.length === 0) return;
    for (const [address] of excess) {
      await (keeps(address)
        ? permissions.grantPermission(driveId, address, "READ", host.key)
        : permissions.revokePermission(driveId, address));
    }
    for (const { operation, address } of operations) {
      await permissions.revokeOperationPermission(driveId, operation, address);
    }
  }
  throw new Error("somebody keeps giving away rights to it");
}

/** Everyone who may open the drive. */
export const readersOf = async (driveId: DriveId): Promise<Set<string>> =>
  new Set((await accessTo(driveId)).grants.map(([address]) => address));

/** Everyone who may change the drive itself, past this API, and shouldn't. */
export async function writersOf(driveId: DriveId): Promise<string[]> {
  if (await isSomebodys(driveId)) return [];
  const { grants, operations } = await accessTo(driveId);
  const byGrant = grants.flatMap(([address, level]) =>
    level === "READ" ? [] : [address],
  );
  return [
    ...new Set([...byGrant, ...operations.map(({ address }) => address)]),
  ];
}
