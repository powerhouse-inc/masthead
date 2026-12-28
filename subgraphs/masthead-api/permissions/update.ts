/** What the start does for documents from before an update of the package. */
import { canonicalJson, type PHDocument } from "document-model";
import { createHash } from "node:crypto";
import { publicationLock } from "../access.js";
import { logFailure } from "../errors.js";
import { withLock } from "../locks.js";
import { datedAfter } from "../writes.js";
import { existing, ifNotGone, inPages } from "./by-id.js";
import {
  allMarked,
  isOurs,
  madeFor,
  remember,
  remembered,
  reserve,
} from "./create.js";
import type { DriveId } from "./find.js";
import { withOwnId } from "./own-id.js";
import {
  grantsFrom,
  groupsOf,
  hasEarlierPolicies,
  POLICIES,
  policiesOf,
  policyOf,
  sameGrants,
} from "./policy.js";
import { switchboard } from "./switchboard.js";
import { systemDrive } from "./system-drive.js";

/**
 * Gives every document of ours that has an earlier policy today's, one after the
 * other. A document gets all of it at once or nothing, so wherever this breaks
 * off, the next start goes on. Until then an earlier policy counts as well.
 */
export async function updatePolicies(): Promise<void> {
  if (!hasEarlierPolicies()) return;
  const done = `policies:${fingerprint()}`;
  if (await remembered(done)) return;
  let isComplete = true;
  // Without the content, which can be long, and there may be many.
  const ids = await allMarked();
  // One that can't be found now has to be looked at again.
  const whenAbsent = (id: string) =>
    ifNotGone(id).catch(() => void (isComplete = false));
  const view = { scopes: ["auth"] };
  for await (const document of inPages(ids, view, whenAbsent)) {
    if (!earlierPolicyOf(document)) continue;
    const { id } = document.header;
    try {
      await update(id);
    } catch (error) {
      isComplete = false;
      logFailure(`Document ${id} keeps its earlier policy for now`, error);
    }
  }
  // Whatever is new gets today's anyway, so no start has to look again.
  if (isComplete) await remember(await systemDrive(), done);
}

/** Tells today's policies from those of any other version of the package. */
function fingerprint(): string {
  const { key } = switchboard().host;
  const groups = { admins: "admins", editors: "editors", authors: "authors" };
  const today = Object.keys(POLICIES).map((type) => [
    type,
    policyOf(type, key, groups),
  ]);
  return createHash("sha256").update(canonicalJson(today)).digest("hex");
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
    // Before the reactor allows it: what the Switchboard may do is for its key.
    await reserve(id, found.today);
    const actions = datedAfter(document, grantsFrom(found.policy, found.today));
    const handle = await withOwnId(() =>
      switchboard().client.write.execute(id, "main", actions),
    );
    const { job } = await handle.readable;
    if (!job.result?.allApplied) throw new Error("The reactor refused it");
  });
}
