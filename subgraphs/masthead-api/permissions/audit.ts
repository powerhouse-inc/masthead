/**
 * The last look at a post's history before it is published.
 *
 * The reactor has checked every signature on arrival, but it places an action
 * by the date its sender wrote on it. So somebody can put an action in before
 * others that were already there, and by that change whose words the post holds
 * or undo a request for changes. This finds it, and compares who signed with
 * who is named.
 */
import type { Action, Operation } from "document-model";
import { logFailure } from "../errors.js";
import { isOurs, madeFor } from "./create.js";
import { driveIsClosed } from "./drive.js";
import {
  driveOf,
  findPublication,
  groupsIn,
  isIntact,
  isPostOf,
  type DriveId,
} from "./find.js";
import {
  DISCUSS,
  EDIT_POSTS,
  postPolicy,
  SERVER_ONLY,
  WRITE_POST,
} from "./policy.js";
import { switchboard } from "./switchboard.js";

export type HistoryCheck = { ok: true } | { ok: false; reason: string };

const BY_PEOPLE = new Set([...WRITE_POST, ...DISCUSS, ...EDIT_POSTS]);
const BY_THE_SWITCHBOARD = new Set(SERVER_ONLY);

const FOREIGN =
  "This post wasn't created with Masthead for this publication, or doesn't belong here alone, so it can't be published. Copy its text into a new post.";
const OPEN =
  "Others than Masthead can change this publication at the moment, so nothing is published. Open its drive in Masthead: it says why, and what to do.";
const CHANGED =
  "This post's history was changed afterwards, so nobody can tell which text was approved. Copy the text into a new post and have it reviewed.";

/**
 * Whether the post was made for this publication, and everything in its history
 * is what it says it is.
 */
export async function checkHistory(
  postId: string,
  publicationId: string,
): Promise<HistoryCheck> {
  const problem = await problemOf(postId, publicationId);
  if (!problem) return { ok: true };
  logFailure(`Post ${postId} can't be published`, problem.detail);
  return { ok: false, reason: problem.reason };
}

interface Problem {
  reason: string;
  /** For the log. */
  detail: string;
}

/** The publication, if it is the one that counts in its drive. */
async function findIfInUse(publicationId: string) {
  const document = await switchboard().client.read.get(publicationId);
  const driveId = madeFor(document) as DriveId | undefined;
  const publication = driveId && (await findPublication(driveId));
  return publication?.header.id === publicationId ? publication : undefined;
}

async function problemOf(
  postId: string,
  publicationId: string,
): Promise<Problem | undefined> {
  const {
    client: { read },
    host: { key },
  } = switchboard();
  const post = await read.get(postId);
  const publication = await findIfInUse(publicationId);
  if (!publication || !(await isPostOf(post, publication))) {
    return {
      reason: FOREIGN,
      detail: "it isn't one of the publication's posts, or is in other places",
    };
  }
  const driveId = driveOf(publication);
  if (!(await driveIsClosed(driveId)) || !(await isIntact(publication))) {
    return { reason: OPEN, detail: "its publication's drive isn't closed" };
  }
  const policy = postPolicy(key, groupsIn(publication));
  if (!(await isOurs(post, policy, driveId))) {
    return { reason: CHANGED, detail: "its policy isn't ours" };
  }

  const [document, auth, global] = await Promise.all(
    ["document", "auth", "global"].map((scope) => operationsOf(postId, scope)),
  );
  // Without these, a stranger's action with an old date would have got in.
  if (auth.length === 0) {
    return { reason: FOREIGN, detail: "its creation broke off" };
  }
  const forged =
    [...document, ...auth].find((one) => signerOf(one)?.app.key !== key) ??
    global.find((one) => !isGenuine(one, key));
  if (forged) {
    return {
      reason: CHANGED,
      detail: `${forged.action.type} isn't signed by whom it names`,
    };
  }
  const misdated = global.find(({ action }) => !tellsItsDate(action));
  if (misdated) {
    return {
      reason: CHANGED,
      detail: `${misdated.action.type} names two different dates`,
    };
  }
  const moved = [document, auth, global].some((log) => !isInOrder(log));
  return moved
    ? { reason: CHANGED, detail: "something was put in before what was there" }
    : undefined;
}

/**
 * Whether the operations count in the order in which they arrived.
 *
 * The log only grows. To put an operation in before others, the reactor adds it
 * at the end, adds those others once more behind it, and notes in `skip` how
 * many rows this replaces. So the first row of each action tells when it came,
 * and the rows that nothing has replaced tell where it counts.
 */
export function isInOrder(log: Operation[]): boolean {
  const counting: Operation[] = [];
  for (const row of log) {
    while ((counting.at(-1)?.index ?? -1) >= row.index - row.skip) {
      counting.pop();
    }
    counting.push(row);
  }
  // What the reactor refuses, now or in the meantime, has no effect.
  const refused = new Set(
    counting.filter((row) => row.deniedReason).map(({ action }) => action.id),
  );
  const idsOf = (rows: Operation[]) => [
    ...new Set(rows.map(({ action }) => action.id)),
  ];
  const arrived = idsOf(log).filter((id) => !refused.has(id));
  const counts = idsOf(counting).filter((id) => !refused.has(id));
  return (
    counts.length === arrived.length &&
    counts.every((id, position) => id === arrived[position])
  );
}

/** An action is stamped a moment after its input was made. */
const SAME_MOMENT_MS = 1000;

/**
 * Whether the date in a person's action is the one the reactor goes by. A review
 * could claim to be older than its slot otherwise.
 */
export function tellsItsDate({ type, input, timestampUtcMs }: Action): boolean {
  const { at } = (input ?? {}) as { at?: string };
  if (!BY_PEOPLE.has(type)) return true;
  const difference = Date.parse(at ?? "") - Date.parse(timestampUtcMs);
  return Math.abs(difference) <= SAME_MOMENT_MS;
}

const signerOf = ({ action }: Operation) => action.context?.signer;

/** Whether the one who had to sign the operation did, with their own key. */
function isGenuine(operation: Operation, serverKey: string): boolean {
  // It changed nothing.
  if (operation.deniedReason) return true;
  const { type, input } = operation.action;
  const signer = signerOf(operation);
  const signedByServer = signer?.app.key === serverKey;
  if (!BY_PEOPLE.has(type)) {
    return BY_THE_SWITCHBOARD.has(type) && signedByServer;
  }
  const named = (input as { by?: { id?: unknown } } | null)?.by?.id;
  return (
    !signedByServer &&
    typeof named === "string" &&
    // Two spellings of an address would be two people.
    named === named.toLowerCase() &&
    signer?.user.address === named
  );
}

/** All rows of a scope, oldest first, also those that were replaced. */
async function operationsOf(
  documentId: string,
  scope: string,
): Promise<Operation[]> {
  const { read } = switchboard().client;
  const found: Operation[] = [];
  let cursor: string | undefined = "";
  while (cursor !== undefined) {
    const paging = { cursor, limit: 200 };
    const page = await read.getOperations(
      documentId,
      { scopes: [scope] },
      undefined,
      paging,
    );
    found.push(...page.results);
    cursor = page.nextCursor;
  }
  return found;
}
