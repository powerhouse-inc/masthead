/** What the start does for documents from before an update of the package. */
import type { PHDocument } from "document-model";
import { publicationLock } from "../access.js";
import { logFailure } from "../errors.js";
import { withLock } from "../locks.js";
import { datedAfter } from "../writes.js";
import { existing, inPages } from "./by-id.js";
import { allMarked, isOurs, madeFor, reserve } from "./create.js";
import type { DriveId } from "./find.js";
import { isBlocked } from "./own-id.js";
import { parentsOf } from "./parents.js";
import {
  grantsFrom,
  groupsOf,
  hasEarlierPolicies,
  policiesOf,
  sameGrants,
} from "./policy.js";
import { switchboard } from "./switchboard.js";

/**
 * Gives every document of ours that has an earlier policy today's, one after the
 * other. A document gets all of it at once or nothing, so wherever this breaks
 * off, the next start goes on. Until then an earlier policy counts as well.
 */
export async function updatePolicies(): Promise<void> {
  if (!hasEarlierPolicies()) return;
  // Without the content, which can be long, and there may be many.
  const ids = await allMarked();
  for await (const document of inPages(ids, { scopes: ["auth"] })) {
    if (!earlierPolicyOf(document)) continue;
    const { id } = document.header;
    try {
      await update(id);
    } catch (error) {
      // The log says already which document is in the way.
      if (isBlocked(error)) continue;
      logFailure(`Document ${id} keeps its earlier policy for now`, error);
    }
  }
}

/** The earlier policy that a document has, and today's for it. */
function earlierPolicyOf({ header, state }: PHDocument) {
  const { grants } = state.auth;
  const { key } = switchboard().host;
  const [today, ...earlier] = policiesOf(
    header.documentType,
    key,
    groupsOf(grants),
  );
  const policy = earlier.find((one) => sameGrants(one.grants, grants));
  return policy && { policy, today };
}

async function update(id: string): Promise<void> {
  const driveId = madeFor(await existing(id));
  if (!driveId) return;
  await withLock(publicationLock(driveId as DriveId), async () => {
    const document = await existing(id);
    const found = earlierPolicyOf(document);
    if (!found || !(await isOurs(document, found.today, driveId))) return;
    // Also makes sure that the id can be written to.
    await parentsOf(id);
    // Before the reactor allows it: what the Switchboard may do is for its key.
    await reserve(id, found.today);
    const handle = await switchboard().client.write.execute(
      id,
      "main",
      datedAfter(document, grantsFrom(found.policy, found.today)),
    );
    const { job } = await handle.readable;
    if (!job.result?.allApplied) throw new Error("The reactor refused it");
  });
}
