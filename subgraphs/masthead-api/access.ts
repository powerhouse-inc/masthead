/**
 * Who is calling, and what they may do. The API writes some documents as the
 * Switchboard itself, and then nothing after these checks stops anyone: every
 * resolver starts here.
 */
import type { BaseSubgraph, Context } from "@powerhousedao/reactor-api";
import type {
  MaterializedDocumentModelModule,
  PHBaseState,
  PHDocument,
} from "document-model";
import { Publication } from "../../document-models/publication/index.js";
import { NotSetUp } from "../../document-models/publication/v1/errors.js";
import { can, type Action, type Role } from "../../lib/roles.js";
import { walletAddress } from "../../lib/typed.js";
import { isAnswer, problem, refusal } from "./errors.js";
import { withLock, withShared } from "./locks.js";
import { isMarked } from "./permissions/create.js";
import { linkedProblem, stateOf } from "./permissions/drive.js";
import {
  findPublication,
  isIntact,
  isOfOtherMode,
  type DriveId,
  type PublicationDocument,
} from "./permissions/find.js";
import { peopleIn } from "./permissions/groups.js";
import { settleReplan } from "./replans.js";
import { keepFree } from "./permissions/own-id.js";
import { switchboard } from "./permissions/switchboard.js";

/** A person at work on a publication. */
export interface Member {
  actor: { id: string; name: string; role: Role };
  publication: PublicationDocument;
  drive: { id: DriveId };
}

/** A wallet address in lower case, or nothing if it isn't one. */
export const asAddress = (typed: string): string | undefined =>
  walletAddress(typed) ?? undefined;

// ── who is calling ────────────────────────────────────────────────────────

/** The caller's address, which is their id everywhere, or a request to sign in. */
export function requireCaller(request: Context, to: string): string {
  const id = asAddress(request.user?.address ?? "");
  if (id) return id;
  throw problem("UNAUTHENTICATED", `Sign in to ${to}.`);
}

/**
 * Reads a document as the caller. The reactor leaves out what its policy
 * doesn't let them see, and this gives nothing if that is the content. Without
 * the `subject` a read would be the Switchboard's own, which sees everything.
 * Only `room/` reads documents like that to show them: one copy for all members,
 * after it has found the caller in the groups that the policies name.
 */
export async function readFor<TState extends PHBaseState>(
  { clients, user }: Context,
  model: MaterializedDocumentModelModule<TState>,
  documentId: string,
): Promise<PHDocument<TState> | undefined> {
  const subject = { address: user?.address, key: user?.appKey };
  // As in `byId`: this knows no slugs.
  const documents = await clients.read.getMany([documentId], { subject });
  // By the type alone, as in `isPublication`.
  return documents.find(
    ({ header, state }) =>
      header.documentType === model.documentModel.global.id &&
      "global" in state,
  ) as PHDocument<TState> | undefined;
}

// ── the drive ─────────────────────────────────────────────────────────────

/** Says a refusal of the Switchboard's in plain words. */
async function allowed<T>(check: Promise<T>, message: string): Promise<T> {
  try {
    return await check;
  } catch (error) {
    if (isAnswer(error) && error.extensions.code === "FORBIDDEN") {
      throw problem("FORBIDDEN", message);
    }
    throw error;
  }
}

/** For somebody who can open the drive, and has no business in it. */
export const notAMember = (request: Context) =>
  problem(
    "NOT_A_MEMBER",
    `You aren't a member of this publication. ${askToBeAdded(request)}`,
  );

/** Whom to ask, and what they need. An admin adds people by their address. */
const askToBeAdded = ({ user }: Context) =>
  `Ask an admin of the publication to add you${user ? `, and give them your address: ${user.address.toLowerCase()}` : ""}.`;

/** Whether this is a drive of ours that the caller may open. */
const isOpenTo = async (driveId: string, { user }: Context) =>
  (await isMarked(driveId)) &&
  switchboard().authorization.canRead(driveId as DriveId, user?.address);

/**
 * The id of the drive that the caller names, if they may open it. A drive that
 * isn't there gets the same answer as one that is closed to them. Whoever knows
 * that it is named by its id (`isId`) spares the lookup, but never the right.
 */
export async function requireDrive(
  subgraph: BaseSubgraph,
  request: Context,
  named: string,
  isId = false,
): Promise<DriveId> {
  const message = `You can't open this drive. ${askToBeAdded(request)}`;
  const driveId = isId
    ? (named as DriveId)
    : await allowed(
        subgraph.resolveCanonicalDocumentId(named, request),
        message,
      ).catch(async (error: unknown) => {
        // Somebody may have claimed its id. With our mark, it is an id for sure.
        if (!(await isOpenTo(named, request))) throw error;
        return named as DriveId;
      });
  if (!(await subgraph.canReadDocument(driveId, request))) {
    throw problem("FORBIDDEN", message);
  }
  return driveId;
}

/** The same for somebody who wants to set up a publication in the drive. */
export async function requireOwnDrive(
  subgraph: BaseSubgraph,
  request: Context,
  named: string,
): Promise<DriveId> {
  const driveId = await requireDrive(subgraph, request, named);
  const { authorization } = switchboard();
  if (await authorization.canWrite(driveId, request.user?.address)) {
    return driveId;
  }
  throw problem(
    "FORBIDDEN",
    "You can read this drive, but not change it, so you can't create a publication in it. Ask whoever made the drive, or create one of your own.",
  );
}

/** Whether the person may protect a publication's drive again. */
export const mayProtect = (person: string): boolean =>
  switchboard().authorization.isSupremeAdmin(person);

/** Refuses everything while others than Masthead decide who gets in. */
async function requireClosed(driveId: DriveId, person: string): Promise<void> {
  const state = await stateOf(driveId);
  if (state === "closed") return;
  if (state === "linked") throw linkedProblem();
  throw problem(
    "DRIVE_OPEN",
    `This drive isn't protected, so everyone can change it, and Masthead doesn't work in it. ${
      mayProtect(person)
        ? "Protect it first."
        : "Ask whoever runs this Switchboard to protect it."
    }`,
  );
}

const otherModeProblem = () =>
  problem(
    "OTHER_MODE",
    "This publication was made with other permission flags on the Switchboard's reactor, so it can't be used with today's. Ask whoever runs the Switchboard to set the four flags back as they were, or create a new publication.",
  );

/**
 * The drive's publication, if Masthead alone decides who gets in, and nobody
 * could have changed it otherwise.
 */
export async function requirePublication(
  driveId: DriveId,
  person: string,
): Promise<PublicationDocument> {
  const found = await findPublication(driveId);
  if (!found) {
    throw (await isOfOtherMode(driveId))
      ? otherModeProblem()
      : refusal(new NotSetUp());
  }
  await requireClosed(driveId, person);
  if (await isIntact(found)) return found;
  throw linkedProblem();
}

// ── the member ────────────────────────────────────────────────────────────

/** The caller as a member of the publication, or why they can't work on it. */
export async function requireMember(
  subgraph: BaseSubgraph,
  request: Context,
  driveId: string,
): Promise<Member> {
  const id = requireCaller(request, "work on this publication");
  const drive = { id: await requireDrive(subgraph, request, driveId) };
  const found = await requirePublication(drive.id, id);
  // For Connect, which finds them by id or slug.
  void keepFree(drive.id);
  void keepFree(found.header.id);
  const publication = await readFor(request, Publication, found.header.id);
  const actor = publication?.state.global.members.find((one) => one.id === id);
  if (!publication || !actor) throw notAMember(request);
  // The reactor goes by the group, and the API must never allow more.
  if (!(await peopleIn(found, actor.role)).includes(id)) {
    throw problem(
      "NOT_A_MEMBER",
      "A change of your role didn't finish. Ask an admin of the publication to set it again.",
    );
  }
  return { actor, publication, drive };
}

/** Refuses an action that the member's role doesn't allow. */
export function requireRole(member: Member, action: Action, own = false) {
  const { role } = member.actor;
  if (can(role, action, own)) return;
  const who = can("EDITOR", action, false) ? "an editor or admin" : "an admin";
  throw problem(
    "FORBIDDEN",
    `Only ${who} of this publication can do that. Ask one to do it, or to change your role.`,
  );
}

/** The lock for everything that changes a drive's publication. */
export const publicationLock = (driveId: DriveId) => `publication:${driveId}`;

/**
 * Before anything else happens there: what a crash has left half done. Where
 * that fails, only what can change slots or times tries again at once.
 */
export const settle = (driveId: DriveId, isNeeded = false): Promise<void> =>
  settleReplan(driveId, publicationLock(driveId), isNeeded);

/**
 * Looks once more, while nobody changes the publication, if the first look says
 * that the caller isn't in it: in the middle of a change of their role they are
 * in no group. Not for whoever holds the publication's lock already.
 */
export async function lookTwice<T>(
  driveId: DriveId,
  look: () => Promise<T>,
): Promise<T> {
  try {
    return await look();
  } catch (error) {
    const code = isAnswer(error) && error.extensions.code;
    if (code !== "NOT_A_MEMBER" && code !== "POST_NOT_FOUND") throw error;
  }
  return withShared(publicationLock(driveId), look);
}

/**
 * Runs the task for a member while nobody else changes the publication. The
 * member's role and the publication are as they are once it is their turn.
 */
export async function withMember<T>(
  subgraph: BaseSubgraph,
  request: Context,
  driveId: string,
  task: (member: Member) => Promise<T>,
): Promise<T> {
  requireCaller(request, "work on this publication");
  const id = await requireDrive(subgraph, request, driveId);
  await settle(id, true);
  return withLock(publicationLock(id), async () =>
    task(await requireMember(subgraph, request, driveId)),
  );
}
