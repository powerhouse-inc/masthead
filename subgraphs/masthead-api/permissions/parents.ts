/**
 * What a document hangs under. The Switchboard passes on every right to a
 * document to whatever hangs under it, so a second parent is a second way in.
 */
import { blocked } from "./by-id.js";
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
 * Such a parent is missing in the results, but the page still counts it. Only
 * for documents of ours: see `blocked`.
 */
export async function parentsOf(documentId: string): Promise<Parents> {
  const { read } = switchboard().client;
  const page = await read
    .getIncomingRelationships(documentId, "child")
    .catch((error: unknown) => {
      throw blocked(error) ?? error;
    });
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
