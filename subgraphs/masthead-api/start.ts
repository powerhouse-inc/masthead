/** What the API does once when the Switchboard starts. */
import { publicationLock, settle } from "./access.js";
import { enterMissing, settleAddress } from "./addresses.js";
import { hadReaders } from "./blog/readers.js";
import { logFailure } from "./errors.js";
import { FOUNDERS, uselessFounders } from "./founders.js";
import { withLock } from "./locks.js";
import { ifNotGone, isDeleted } from "./permissions/by-id.js";
import {
  askTheReactor,
  enforcement,
  testPermissions,
} from "./permissions/enforcement.js";
import { stateOf, writersOf } from "./permissions/drive.js";
import {
  driveOf,
  findPublications,
  isIntact,
  isPublication,
  withoutNote,
  type PublicationDocument,
} from "./permissions/find.js";
import { madeFor } from "./permissions/create.js";
import { reconcileMembers } from "./permissions/groups.js";
import { discardWithDrive } from "./permissions/new-publication.js";
import { keepFree } from "./permissions/own-id.js";
import {
  introduced,
  isEnforcing,
  isIntroduced,
  isSignedIn,
  PATIENCE_MS,
  whatIsAbsent,
} from "./permissions/switchboard.js";
import { updatePolicies } from "./permissions/update.js";
import { CREATIONS } from "./shared.js";

/**
 * Says what the Switchboard lacks to run Masthead, or finishes the changes of
 * members that a crash has interrupted, and then what an update of the package
 * needs.
 */
export async function start(): Promise<void> {
  const late = setTimeout(
    () => logFailure("Masthead hasn't started", whatIsAbsent()),
    PATIENCE_MS,
  );
  late.unref();
  await isIntroduced();
  clearTimeout(late);
  await askTheReactor();
  if (isEnforcing() && !introduced().host?.address) {
    await isReady();
    // The one thing that can change while it runs.
    await isSignedIn();
  }
  await testPermissions();
  if (!(await isReady())) return;
  const useless = uselessFounders();
  if (useless > 0) {
    logFailure(FOUNDERS, `${useless} of its entries aren't wallet addresses`);
  }
  await enterMissing();
  for await (const publication of findPublications()) {
    try {
      await check(publication);
    } catch (error) {
      logFailure(
        `Publication ${publication.header.id} couldn't be checked`,
        error,
      );
    }
  }
  for await (const document of withoutNote()) {
    logFailure(
      `Publication ${document.header.id}`,
      `the right named masthead:publications is gone, so nobody finds it any more, and its address is free for others. Only somebody who runs this Switchboard can have taken it away, or its creation broke off at the very end. To get the publication back, put this into the table DocumentPermission: its id, the userAddress masthead:publications, READ, and as grantedBy ${introduced().host?.key}. Its drive is ${madeFor(document)}`,
    );
  }
  await updatePolicies();
}

/** Whether Masthead can run here. Logs what is missing if it can't. */
async function isReady(): Promise<boolean> {
  const state = await enforcement();
  if (state.ok) return true;
  logFailure(
    "Masthead can't run on this Switchboard yet",
    state.missing.join(" "),
  );
  return false;
}

async function check(publication: PublicationDocument): Promise<void> {
  const driveId = driveOf(publication);
  const drive = `Drive ${driveId}`;
  if (await isDeleted(driveId)) {
    // Not while the same publication is being made again.
    await withLock(CREATIONS, () => discardWithDrive(publication));
    logFailure(
      drive,
      "it was deleted, so its publication and groups are deleted now as well. Its posts are still in the database",
    );
    return;
  }
  await keepFree(driveId);
  await keepFree(publication.header.id);
  const state = await stateOf(driveId);
  if (state === "open") {
    logFailure(drive, "it isn't protected, so its publication can't be used");
  } else if (state === "linked") {
    logFailure(drive, "it hangs under another one, so it can't be used");
  } else if (!(await isIntact(publication))) {
    logFailure(drive, "parts of its publication were changed past Masthead");
  }
  if ((await writersOf(driveId)).length > 0) {
    logFailure(drive, "somebody other than the Switchboard may write to it");
  }
  await settle(driveId, true);
  await withLock(publicationLock(driveId), async () => {
    const { id } = publication.header;
    const now = await ifNotGone(id);
    if (now && isPublication(now)) {
      await settleAddress(now, await hadReaders(id));
    }
    await reconcileMembers(id);
  });
}
