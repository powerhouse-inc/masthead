/** What the API does once when the Switchboard starts. */
import { publicationLock } from "./access.js";
import { logFailure } from "./errors.js";
import { withLock } from "./locks.js";
import { enforcement } from "./permissions/enforcement.js";
import { driveOf, findPublications, writersOf } from "./permissions/find.js";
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
  for (const { header } of await findPublications()) {
    const driveId = await driveOf(header.id);
    if (!driveId) continue;
    try {
      await withLock(publicationLock(driveId), () =>
        reconcileMembers(header.id),
      );
    } catch (error) {
      logFailure(`Publication ${header.id} couldn't be checked`, error);
    }
    if ((await writersOf(driveId)).length > 0) {
      logFailure(
        `Drive ${driveId}`,
        "somebody other than the Switchboard may write to it",
      );
    }
  }
}
