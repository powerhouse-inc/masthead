/**
 * The drive of a publication. The reactor doesn't guard it, only the
 * Switchboard's tables do: whoever may write to it could change what is in it,
 * and whoever owns it could let anyone in. So it belongs to the Switchboard
 * itself, hangs under nothing, and people may only read it.
 */
import { logFailure, problem } from "../errors.js";
import type { DriveId } from "./find.js";
import { parentsOf, whoLinked } from "./parents.js";
import { switchboard } from "./switchboard.js";

/** Everybody's rights on the drive, from the database and not from a cache. */
async function accessTo(driveId: DriveId) {
  const { permissions } = switchboard();
  const access = await permissions.loadPermissionSnapshots([driveId]);
  const found = access.get(driveId);
  if (!found) throw new Error("The Switchboard doesn't answer for a drive");
  return found;
}

// ── whether it is closed ──────────────────────────────────────────────────

/** `open`: people decide who gets in. `linked`: it hangs under something. */
export type DriveState = "closed" | "open" | "linked";

/** Whether Masthead alone decides who gets into the drive. */
export async function stateOf(driveId: DriveId): Promise<DriveState> {
  if ((await parentsOf(driveId)).count > 0) return "linked";
  const { isProtected, ownerAddress } = await accessTo(driveId);
  // It is stored in lower case, like an address.
  const isOwned = ownerAddress === switchboard().host.key.toLowerCase();
  return isProtected && isOwned ? "closed" : "open";
}

/** While a drive isn't closed, nothing in it may be used. */
export const driveIsClosed = async (driveId: DriveId): Promise<boolean> =>
  (await stateOf(driveId)) === "closed";

/** Why a drive that hangs under another one can't be used, and the way out. */
export async function linkedProblem(driveId: DriveId, person: string) {
  const { authorization, permissions } = switchboard();
  const { ids, count } = await parentsOf(driveId);
  const parents = await Promise.all(
    (ids as DriveId[]).map(async (id) => ({
      id,
      mine: await authorization.canWrite(id, person),
      by: await whoLinked(id, driveId),
      owner: await permissions.getDocumentOwner(id),
    })),
  );
  const sentences = [
    "This drive hangs under another one, so whoever may change that one could change everything in here. Create a new drive, and set up the publication there.",
  ];
  if (ids.length === count && parents.every(({ mine }) => mine)) {
    sentences.push(
      `Or take this drive out of the other one, which you may change, and try again: ${ids.join(", ")}.`,
    );
  }
  for (const { by, owner } of parents) {
    if (by) sentences.push(`${by} put it there.`);
    else if (owner) sentences.push(`The other one belongs to ${owner}.`);
  }
  return problem("DRIVE_LINKED", sentences.join(" "));
}

// ── closing it: first `protect`, then `handOver` ──────────────────────────

/** Runs a step of closing the drive, and says in plain words if it fails. */
async function orRefuse(driveId: DriveId, step: () => Promise<void>) {
  try {
    await step();
  } catch (error) {
    logFailure(`Drive ${driveId} couldn't be closed`, error);
    throw problem(
      "NOT_PROTECTED",
      "The drive couldn't be protected and handed over to Masthead, so nothing was created in it. Try again in a moment.",
    );
  }
}

/** Shuts out everybody who has no right to the drive. It stays its owner's. */
export async function protect(driveId: DriveId, person: string): Promise<void> {
  await orRefuse(driveId, async () => {
    await switchboard().permissions.setDocumentProtection(driveId, true);
    if ((await accessTo(driveId)).isProtected) return;
    throw new Error("it is still open");
  });
  // From now on nobody can hang it under anything. This finds who just has.
  if ((await parentsOf(driveId)).count > 0) {
    throw await linkedProblem(driveId, person);
  }
}

/**
 * Makes the drive the Switchboard's own, so that only an admin of the
 * Switchboard can open it again. An owner could always let themselves in.
 * Nobody keeps more than a right to read it, and that only if `keeps` says so.
 */
export const handOver = (
  driveId: DriveId,
  keeps: (address: string) => boolean,
): Promise<void> =>
  orRefuse(driveId, async () => {
    const { permissions, host } = switchboard();
    await permissions.setDocumentOwner(driveId, host.key);
    await limitToReading(driveId, keeps);
    if (!(await driveIsClosed(driveId))) throw new Error("it is still open");
  });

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
  const { permissions, host } = switchboard();
  for (let round = 0; round < ROUNDS; round++) {
    const { grants, operationGrants } = await accessTo(driveId);
    const excess = [...grants].filter(
      ([address, level]) => level !== "READ" || !keeps(address),
    );
    // A right to a single operation counts even on a protected drive.
    const single = [...operationGrants].flatMap(([operation, addresses]) =>
      [...addresses].map((address) => ({ operation, address })),
    );
    if (excess.length === 0 && single.length === 0) return;
    for (const [address] of excess) {
      await (keeps(address)
        ? permissions.grantPermission(driveId, address, "READ", host.key)
        : permissions.revokePermission(driveId, address));
    }
    for (const { operation, address } of single) {
      await permissions.revokeOperationPermission(driveId, operation, address);
    }
  }
  throw new Error("somebody keeps giving away rights to it");
}

/** Everyone who may change the drive itself, past this API. */
export async function writersOf(driveId: DriveId): Promise<string[]> {
  const { grants, operationGrants } = await accessTo(driveId);
  const byGrant = [...grants].flatMap(([address, level]) =>
    level === "READ" ? [] : [address],
  );
  const byOperation = [...operationGrants.values()].flatMap((addresses) => [
    ...addresses,
  ]);
  return [...new Set([...byGrant, ...byOperation])];
}
