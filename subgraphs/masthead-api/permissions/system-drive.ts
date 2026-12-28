/** The API's own drive, for what belongs to no publication. */
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import { withLock } from "../locks.js";
import { idOf, makeDocument, remember, remembered } from "./create.js";
import { policyOf } from "./policy.js";
import { switchboard } from "./switchboard.js";

const NAME = "masthead-system";

/**
 * The id of the API's drive, which is made the first time. Nobody can read or
 * change it but the Switchboard.
 */
export const systemDrive = (): Promise<string> =>
  withLock(NAME, async () => {
    const known = await remembered(NAME);
    if (known) return known;
    const origin = {
      nonce: crypto.randomUUID(),
      createdAtUtcIso: new Date().toISOString(),
    };
    const driveId = await makeDocument({
      origin,
      type: driveDocumentType,
      policy: policyOf(driveDocumentType, switchboard().host.key),
      global: { name: NAME, icon: null, nodes: [] },
      driveId: await idOf(driveDocumentType, origin),
    });
    await remember(driveId, NAME);
    return driveId;
  });
