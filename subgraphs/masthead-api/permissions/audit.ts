/**
 * The last look at a post's history before it is published.
 *
 * The reactor has checked every signature on arrival, but it places an action
 * by the date its sender wrote on it. So somebody can put an action in before
 * others that were already there, and by that change whose words the post holds
 * or undo a request for changes. This finds it, and compares who signed with
 * who is named.
 */
import {
  canonicalJson,
  creationState,
  type Action,
  type Operation,
  type PHDocument,
} from "document-model";
import { isAnswer, logFailure } from "../errors.js";
import { byId, ifNotGone } from "./by-id.js";
import { grantsAgain, isOurs, madeFor } from "./create.js";
import { driveIsClosed } from "./drive.js";
import {
  driveOf,
  findPublication,
  groupsIn,
  isIntact,
  isPostOf,
  type DriveId,
} from "./find.js";
import { withOwnId } from "./own-id.js";
import {
  DISCUSS,
  EDIT_POSTS,
  grantsFrom,
  groupsOf,
  policiesOf,
  sameGrants,
  SERVER_ONLY,
  WRITE_POST,
  type Policy,
} from "./policy.js";
import { switchboard } from "./switchboard.js";

export type HistoryCheck =
  | { ok: true }
  /** A no, for as long as nobody changes the post. */
  | { ok: false; reason: string }
  /**
   * It couldn't be checked just now, which says nothing of the post. Ask again,
   * and never make a final no of it. The text says why. It has a name of its own
   * so that nobody takes it for a `reason`.
   */
  | { ok: false; later: string };

const BY_PEOPLE = new Set([...WRITE_POST, ...DISCUSS, ...EDIT_POSTS]);
const BY_THE_SWITCHBOARD = new Set(SERVER_ONLY);

const FOREIGN =
  "This post wasn't created with Masthead for this publication, or doesn't belong here alone, so it can't be published. Copy its text into a new post.";
const GONE =
  "This post doesn't exist any more, so it can't be published. Write a new one.";
const OPEN =
  "Others than Masthead can change this publication at the moment, so nothing is published. Open its drive in Masthead: it says why, and what to do.";
const CHANGED =
  "This post's history was changed afterwards, so nobody can tell which text was approved. Copy the text into a new post and have it reviewed.";

const LOST =
  "Something that somebody did to this post, such as an edit or a request for changes, was accepted and no longer counts. So nobody can tell whether it should go out like this. Copy its text into a new post and have it reviewed.";

const UNREAD =
  "The Switchboard couldn't read all of this post and its publication just now, so it isn't published yet. If this lasts for more than a few minutes, ask whoever runs the Switchboard to look at its log.";

/**
 * Whether the post was made for this publication, and everything in its history
 * is what it says it is.
 */
export async function checkHistory(
  postId: string,
  publicationId: string,
): Promise<HistoryCheck> {
  let problem: Problem | undefined;
  try {
    await requireReadable(postId, publicationId);
    problem = await problemOf(postId, publicationId);
    // Something may have been missing just now, and looked like a change.
    if (problem) await requireReadable(postId, publicationId);
  } catch (error) {
    // The log has these already.
    if (isAnswer(error)) return { ok: false, later: error.message };
    logFailure(`Post ${postId} couldn't be checked`, error);
    return { ok: false, later: UNREAD };
  }
  if (!problem) return { ok: true };
  logFailure(`Post ${postId} can't be published`, problem.detail);
  return { ok: false, reason: problem.reason };
}

/**
 * Refuses unless the post, its publication, the drive and the groups can all be
 * found, or are certainly gone. What only can't be found at the moment would
 * look like a post that somebody has tampered with.
 */
async function requireReadable(
  postId: string,
  publicationId: string,
): Promise<void> {
  await ifNotGone(postId);
  const publication = await ifNotGone(publicationId);
  if (!publication) return;
  const driveId = madeFor(publication);
  const groups = groupsOf(publication.state.auth.grants);
  for (const id of [
    driveId,
    groups?.admins,
    groups?.editors,
    groups?.authors,
  ]) {
    if (id) await ifNotGone(id);
  }
}

interface Problem {
  reason: string;
  /** For the log. */
  detail: string;
}

/** The publication, if it is the one that counts in its drive. */
async function findIfInUse(publicationId: string) {
  const document = await byId(publicationId);
  const driveId = document && (madeFor(document) as DriveId | undefined);
  const publication = driveId && (await findPublication(driveId));
  return publication?.header.id === publicationId ? publication : undefined;
}

async function problemOf(
  postId: string,
  publicationId: string,
): Promise<Problem | undefined> {
  const { key } = switchboard().host;
  const post = await byId(postId);
  if (!post) return { reason: GONE, detail: "it is gone" };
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
  const policies = policiesOf(
    post.header.documentType,
    key,
    groupsIn(publication),
  );
  if (!(await isOurs(post, policies[0], driveId))) {
    return { reason: CHANGED, detail: "its policy isn't ours" };
  }

  const [document, auth, global] = await Promise.all(
    ["document", "auth", "global"].map((scope) => operationsOf(postId, scope)),
  );
  // For a moment, the id can lead to whoever has it as a slug.
  if (madeBy(document) !== postId) throw new Error("Its log couldn't be read");
  const itself = countingRows(document);
  const access = countingRows(auth);
  if (
    !isOnlyUpgraded(post, itself) ||
    !hadOnlyOurPolicies(post, itself, access, policies)
  ) {
    return { reason: CHANGED, detail: "its policy or itself was replaced" };
  }
  const forged =
    [...itself, ...access].find((one) => signerOf(one)?.app.key !== key) ??
    countingRows(global).find((one) => !isGenuine(one, key));
  if (forged) {
    return {
      reason: CHANGED,
      detail: `${forged.action.type} isn't signed by whom it names`,
    };
  }
  const misdated = countingRows(global).find(
    ({ action }) => !tellsItsDate(action),
  );
  if (misdated) {
    return {
      reason: CHANGED,
      detail: `${misdated.action.type} names two different dates`,
    };
  }
  if ([document, auth, global].some((log) => !isInOrder(log))) {
    return {
      reason: CHANGED,
      detail: "something was put in before what was there",
    };
  }
  const lost = judgedAnew(global);
  return (
    lost && {
      reason: LOST,
      detail: `${lost.action.type} at ${lost.index} counted when it came and doesn't any more, or the other way round`,
    }
  );
}

type Plain = Pick<Action, "type" | "input">;

/** The same text for the same actions, whoever signed them and when. */
const textOf = ({ type, input }: Plain) => canonicalJson({ type, input });

const startsWith = (log: string[], first: string[]) =>
  first.every((text, index) => log[index] === text);

/**
 * Whether nothing but the package has touched the post itself since its
 * creation. It may have been upgraded to the next versions of its model, one
 * after the other. The first state comes with the creation: an upgrade that
 * brings one, too, would replace everything that people wrote and approved.
 */
function isOnlyUpgraded(
  { header }: PHDocument,
  document: Operation[],
): boolean {
  const types = document.map(({ action }) => action.type).join();
  if (!types.startsWith("CREATE_DOCUMENT,UPGRADE_DOCUMENT")) return false;
  const [, first, ...upgrades] = document.map(({ action }) => action);
  let version = versionIn(first);
  for (const upgrade of upgrades) {
    const toVersion = versionIn(upgrade);
    // Where the document was at then. The reactor has compared that.
    const { revision } = upgrade.input as { revision?: unknown };
    const expected = {
      type: "UPGRADE_DOCUMENT",
      input: {
        documentId: header.id,
        model: header.documentType,
        fromVersion: version,
        toVersion,
        ...(revision !== undefined && { revision }),
      },
    };
    if (!(toVersion > version) || textOf(upgrade) !== textOf(expected)) {
      return false;
    }
    version = toVersion;
  }
  return true;
}

/** The id of the document that a log is about. */
const madeBy = (document: Operation[]) =>
  (document.at(0)?.action.input as { documentId?: string } | undefined)
    ?.documentId;

const versionIn = ({ input }: Action): number =>
  (input as { toVersion: number }).toVersion;

/**
 * Whether the post has only ever had policies of ours: the one of its creation,
 * and then newer ones, as an update of the package gives them. Opened for a
 * moment and closed again, a policy looks as it should, and has let somebody in.
 */
function hadOnlyOurPolicies(
  post: PHDocument,
  document: Operation[],
  auth: Operation[],
  policies: Policy[],
): boolean {
  const created = creationState(document)?.auth.grants ?? [];
  const oldest = policies.findIndex(({ grants }) =>
    sameGrants(grants, created),
  );
  if (oldest < 0) return false;
  /** Whether the rest of the log leads from this policy to the present one. */
  const leadsOn = (from: number, log: string[]): boolean =>
    log.length === 0
      ? sameGrants(policies[from].grants, post.state.auth.grants)
      : policies.slice(0, from).some((newer, index) => {
          const change = grantsFrom(policies[from], newer).map(textOf);
          return (
            startsWith(log, change) && leadsOn(index, log.slice(change.length))
          );
        });
  const log = auth.map(({ action }) => textOf(action));
  const first = grantsAgain(policies[oldest]).map(textOf);
  return startsWith(log, first) && leadsOn(oldest, log.slice(first.length));
}

/**
 * The rows that nothing has replaced, in the order in which they count.
 *
 * The log only grows. To put an operation in before others, the reactor adds it
 * at the end, adds those others once more behind it, and notes in `skip` how
 * many rows this replaces.
 */
function standingRows(log: Operation[]): Operation[] {
  const standing: Operation[] = [];
  for (const row of log) {
    while ((standing.at(-1)?.index ?? -1) >= row.index - row.skip) {
      standing.pop();
    }
    standing.push(row);
  }
  return standing;
}

/** Those that have an effect. The reactor may refuse one, also later on. */
const countingRows = (log: Operation[]): Operation[] =>
  standingRows(log).filter(({ deniedReason }) => !deniedReason);

const hasEffect = ({ deniedReason, error }: Operation) =>
  !deniedReason && !error;

/**
 * An action that had an effect when it came and has none now, or the other way
 * round. The reactor judges by dates, so a change of roles that is dated before
 * something can take it back, and others fall with it, such as the request for
 * changes about it. The door doesn't let that happen (see `accepted.ts`): this
 * is for when it does all the same.
 */
export function judgedAnew(log: Operation[]): Operation | undefined {
  const now = new Set(
    standingRows(log)
      .filter(hasEffect)
      .map(({ action }) => action.id),
  );
  const seen = new Set<string>();
  return log.find((row) => {
    const { id } = row.action;
    const isFirst = !seen.has(id);
    seen.add(id);
    return isFirst && hasEffect(row) !== now.has(id);
  });
}

/**
 * Whether the operations count in the order in which they arrived. The first
 * row of each action tells when it came, and `standingRows` where it counts.
 */
export function isInOrder(log: Operation[]): boolean {
  const refused = new Set(
    standingRows(log)
      .filter(({ deniedReason }) => deniedReason)
      .map(({ action }) => action.id),
  );
  const idsOf = (rows: Operation[]) => [
    ...new Set(rows.map(({ action }) => action.id)),
  ];
  const arrived = idsOf(log).filter((id) => !refused.has(id));
  const counts = idsOf(countingRows(log));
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
    const page: Awaited<ReturnType<typeof read.getOperations>> =
      await withOwnId(
        () =>
          read.getOperations(
            documentId,
            { scopes: [scope] },
            undefined,
            paging,
          ),
        "readable",
      );
    found.push(...page.results);
    cursor = page.nextCursor;
  }
  return found;
}
