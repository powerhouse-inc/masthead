/**
 * What a document hangs under. The Switchboard passes on every right to a
 * document to whatever hangs under it, so a second parent is a second way in.
 */
import { byId, isDeleted } from "./by-id.js";
import { switchboard } from "./switchboard.js";

/**
 * The ids of a document's parents, by the reactor's own index. That goes by ids
 * and knows no slugs. It also names a parent whose policy hides it from the
 * Switchboard, and one that is deleted.
 */
export async function parentsOf(documentId: string): Promise<string[]> {
  const { relations } = switchboard();
  const ids: string[] = [];
  let cursor: string | undefined = "0";
  while (cursor !== undefined) {
    const paging = { cursor, limit: 100 };
    const page: Awaited<ReturnType<typeof relations.getIncoming>> =
      await relations.getIncoming(documentId, ["child"], paging);
    ids.push(...page.results.map(({ sourceId }) => sourceId));
    cursor = page.nextCursor;
  }
  return ids;
}

/**
 * Whether the document hangs under anything but this drive that rights could
 * come from. A deleted parent passes none on, and nobody can take its link back.
 * One that only can't be found counts.
 */
export async function hangsUnderOthers(
  documentId: string,
  driveId?: string,
): Promise<boolean> {
  for (const id of await parentsOf(documentId)) {
    if (id !== driveId && !(await isDeleted(id))) return true;
  }
  return false;
}

/** Whether the document hangs under this drive, and under nothing else. */
export async function hangsOnlyUnder(
  documentId: string,
  driveId: string,
): Promise<boolean> {
  return (
    (await parentsOf(documentId)).includes(driveId) &&
    !(await hangsUnderOthers(documentId, driveId)) &&
    (await byId(driveId, { scopes: ["document"] })) !== undefined
  );
}
