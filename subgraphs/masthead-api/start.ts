/** What the API does once when the Switchboard starts. */
import { publicationLock } from "./access.js";
import { logFailure } from "./errors.js";
import { withLock } from "./locks.js";
import { enforcement } from "./permissions/enforcement.js";
import { stateOf, writersOf } from "./permissions/drive.js";
import {
  driveOf,
  findPublications,
  isIntact,
  type PublicationDocument,
} from "./permissions/find.js";
import { reconcileMembers } from "./permissions/groups.js";
import { isIntroduced } from "./permissions/switchboard.js";

/**
 * Says what the Switchboard lacks to run Masthead, or finishes the changes of
 * members that a crash has interrupted.
 */
export async function start(): Promise<void> {
  await isIntroduced();
  const state = await enforcement();
  if (!state.ok) {
    logFailure(
      "Masthead can't run on this Switchboard yet",
      state.missing.join(" "),
    );
    return;
  }
  for (const publication of await findPublications()) {
    try {
      await check(publication);
    } catch (error) {
      logFailure(
        `Publication ${publication.header.id} couldn't be checked`,
        error,
      );
    }
  }
}

async function check(publication: PublicationDocument): Promise<void> {
  const driveId = driveOf(publication);
  const drive = `Drive ${driveId}`;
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
  await withLock(publicationLock(driveId), () =>
    reconcileMembers(publication.header.id),
  );
}
