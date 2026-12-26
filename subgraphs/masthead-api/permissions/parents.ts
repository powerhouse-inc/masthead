/**
 * What a document hangs under. The Switchboard passes on every right to a
 * document to whatever hangs under it, so a second parent is a second way in.
 */
import { byId } from "./by-id.js";
import { switchboard } from "./switchboard.js";

/**
 * The ids of a document's parents, by the reactor's own index. That goes by ids
 * and knows no slugs. It also names a parent whose policy hides it from the
 * Switchboard, and one that is deleted.
 */
export async function parentsOf(documentId: string): Promise<string[]> {
  const { relations } = switchboard();
  const { results } = await relations.getIncoming(documentId, ["child"]);
  return results.map(({ sourceId }) => sourceId);
}

/** Whether the document hangs under this drive, and under nothing else. */
export async function hangsOnlyUnder(
  documentId: string,
  driveId: string,
): Promise<boolean> {
  const [parent, ...others] = await parentsOf(documentId);
  return (
    parent === driveId &&
    others.length === 0 &&
    (await byId(driveId, { scopes: ["document"] })) !== undefined
  );
}
