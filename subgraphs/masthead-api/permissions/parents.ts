/**
 * What a document hangs under. The Switchboard passes on every right to a
 * document to whatever hangs under it, so a second parent is a second way in.
 */
import { problem } from "../errors.js";
import { isThere } from "./by-id.js";
import { withOwnId } from "./own-id.js";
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
 * Refuses if it can't be told whether one is deleted.
 */
export async function hangsUnderOthers(
  documentId: string,
  driveId?: string,
): Promise<boolean> {
  for (const id of await parentsOf(documentId)) {
    if (id !== driveId && (await isThere(id))) return true;
  }
  return false;
}

/** Whether the document hangs under this drive, and under nothing else. */
export async function hangsOnlyUnder(
  documentId: string,
  driveId: string,
): Promise<boolean> {
  if (!(await parentsOf(documentId)).includes(driveId)) {
    if (!(await isLinked(documentId, driveId))) return false;
    throw problem(
      "NOT_NOW",
      "The Switchboard hasn't read in yet where all parts of this publication belong, so nothing was changed. Try again in a minute.",
    );
  }
  return (
    !(await hangsUnderOthers(documentId, driveId)) && (await isThere(driveId))
  );
}

/** Whether the drive's log says that the document hangs there. */
async function isLinked(documentId: string, driveId: string): Promise<boolean> {
  const { read } = switchboard().client;
  const actionTypes = ["ADD_RELATIONSHIP", "REMOVE_RELATIONSHIP"];
  let is = false;
  let cursor: string | undefined = "";
  while (cursor !== undefined) {
    const paging = { cursor, limit: 200 };
    const page: Awaited<ReturnType<typeof read.getOperations>> =
      await withOwnId(
        () =>
          read.getOperations(
            driveId,
            { scopes: ["document"] },
            { actionTypes },
            paging,
          ),
        "readable",
      );
    for (const { action, error, deniedReason } of page.results) {
      const { targetId, relationshipType } = action.input as {
        targetId?: string;
        relationshipType?: string;
      };
      if (targetId !== documentId || relationshipType !== "child") continue;
      if (!error && !deniedReason) is = action.type === actionTypes[0];
    }
    cursor = page.nextCursor;
  }
  return is;
}
