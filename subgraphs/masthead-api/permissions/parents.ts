/**
 * What a document hangs under. The Switchboard passes on every right to a
 * document to whatever hangs under it, so a second parent is a second way in.
 */
import { switchboard } from "./switchboard.js";

export interface Parents {
  /** Those that the Switchboard may see. */
  ids: string[];
  /** All of them, also the hidden ones. */
  count: number;
}

/**
 * The parents of a document. One can be hidden: the policy of a stranger's
 * document may keep the Switchboard from reading it, and stop doing so later.
 * Such a parent is missing in the results, but the page still counts it.
 */
export async function parentsOf(documentId: string): Promise<Parents> {
  const page = await switchboard().client.read.getIncomingRelationships(
    documentId,
    "child",
  );
  const ids = page.results.map(({ header }) => header.id);
  return { ids, count: Math.max(ids.length, page.options.limit) };
}

/** Whether the document hangs under this drive, and under nothing else. */
export async function hangsOnlyUnder(
  documentId: string,
  driveId: string,
): Promise<boolean> {
  const { ids, count } = await parentsOf(documentId);
  return count === 1 && ids[0] === driveId;
}

/**
 * Who put the child under the parent, if they signed it. Whatever comes
 * unsigned is signed by the Switchboard, and then nobody can tell.
 */
export async function whoLinked(
  parentId: string,
  childId: string,
): Promise<string | undefined> {
  const { client, host } = switchboard();
  let cursor: string | undefined = "";
  while (cursor !== undefined) {
    const page = await client.read.getOperations(
      parentId,
      { scopes: ["document"] },
      { actionTypes: ["ADD_RELATIONSHIP"] },
      { cursor, limit: 200 },
    );
    for (const { action } of page.results) {
      const signer = action.context?.signer;
      const { targetId } = action.input as { targetId?: string };
      if (targetId === childId && signer && signer.app.key !== host.key) {
        // Anybody may have written this log.
        const { user } = signer as Partial<typeof signer>;
        return user?.address.toLowerCase();
      }
    }
    cursor = page.nextCursor;
  }
  return undefined;
}
