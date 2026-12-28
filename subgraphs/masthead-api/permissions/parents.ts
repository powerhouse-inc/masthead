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

const notYet = () =>
  problem(
    "NOT_NOW",
    "The Switchboard hasn't read in yet where all parts of this publication belong, so nothing was changed. Try again in a minute.",
  );

/**
 * Whether the document hangs under anything but this drive that rights could
 * come from. A deleted parent passes none on, and nobody can take its link back.
 * Refuses if it can't be told whether one is deleted, or if the index still has
 * a link that was taken away.
 */
export async function hangsUnderOthers(
  documentId: string,
  driveId?: string,
): Promise<boolean> {
  for (const id of await parentsOf(documentId)) {
    if (id === driveId || !(await isThere(id))) continue;
    if ((await linkIn(documentId, id)) === "removed") throw notYet();
    return true;
  }
  return false;
}

/** Whether the document hangs under this drive, and under nothing else. */
export async function hangsOnlyUnder(
  documentId: string,
  driveId: string,
): Promise<boolean> {
  if (!(await parentsOf(documentId)).includes(driveId)) {
    const link = await linkIn(documentId, driveId);
    if (link === "removed" || link === "never") return false;
    throw notYet();
  }
  return (
    !(await hangsUnderOthers(documentId, driveId)) && (await isThere(driveId))
  );
}

/**
 * What the log of a drive, or of any other parent, says of the document's place
 * there. "Unknown" if that log is empty: every document has a creation in it, so
 * it can't be read just now, or not by us.
 */
export async function linkIn(
  documentId: string,
  parentId: string,
): Promise<"added" | "removed" | "never" | "unknown"> {
  const { read } = switchboard().client;
  const actionTypes = ["ADD_RELATIONSHIP", "REMOVE_RELATIONSHIP"];
  let link: "added" | "removed" | undefined;
  let cursor: string | undefined = "";
  while (cursor !== undefined) {
    const paging = { cursor, limit: 200 };
    const page: Awaited<ReturnType<typeof read.getOperations>> =
      await withOwnId(
        () =>
          read.getOperations(
            parentId,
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
      if (error || deniedReason) continue;
      link = action.type === actionTypes[0] ? "added" : "removed";
    }
    cursor = page.nextCursor;
  }
  if (link) return link;
  const whole = await withOwnId(
    () =>
      read.getOperations(parentId, { scopes: ["document"] }, undefined, {
        cursor: "",
        limit: 1,
      }),
    "readable",
  );
  return whole.results.length > 0 ? "never" : "unknown";
}
