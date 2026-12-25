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
import { isAnswer, problem, refusal } from "./errors.js";
import { withLock } from "./locks.js";
import { blocked } from "./permissions/by-id.js";
import { isMarked } from "./permissions/create.js";
import { linkedProblem, stateOf } from "./permissions/drive.js";
import {
  findPublication,
  groupsIn,
  isIntact,
  type DriveId,
  type PublicationDocument,
} from "./permissions/find.js";
import { peopleIn } from "./permissions/groups.js";
import { switchboard } from "./permissions/switchboard.js";

/** A person at work on a publication. */
export interface Member {
  actor: { id: string; name: string; role: Role };
  publication: PublicationDocument;
  drive: { id: DriveId };
}

const ADDRESS = /^0x[0-9a-f]{40}$/;

/** A wallet address in lower case, or nothing if it isn't one. */
export function asAddress(typed: string): string | undefined {
  const address = typed.trim().toLowerCase();
  return ADDRESS.test(address) ? address : undefined;
}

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
 * the `subject` a read would be the Switchboard's own, which sees everything:
 * no other place in the API reads a document to show it.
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

/** Whom to ask, and what they need. An admin adds people by their address. */
const askToBeAdded = ({ user }: Context) =>
  `Ask an admin of the publication to add you${user ? `, and give them your address: ${user.address.toLowerCase()}` : ""}.`;

/** Why nobody can work in this drive of ours now, for those who may open it. */
async function whyBlocked(driveId: string, { user }: Context) {
  const { authorization, client } = switchboard();
  if (!(await isMarked(driveId))) return undefined;
  if (!(await authorization.canRead(driveId as DriveId, user?.address))) {
    return undefined;
  }
  return client.read.resolveIdOrSlug(driveId).then(() => undefined, blocked);
}

/**
 * The id of the drive that the caller names, if they may open it. A drive that
 * isn't there gets the same answer as one that is closed to them.
 */
export async function requireDrive(
  subgraph: BaseSubgraph,
  request: Context,
  named: string,
): Promise<DriveId> {
  const message = `You can't open this drive. ${askToBeAdded(request)}`;
  const driveId = await allowed(
    subgraph.resolveCanonicalDocumentId(named, request),
    message,
  ).catch(async (error: unknown) => {
    throw (await whyBlocked(named, request)) ?? error;
  });
  await allowed(subgraph.assertCanRead(driveId, request), message);
  return driveId;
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

/**
 * The drive's publication, if Masthead alone decides who gets in, and nobody
 * could have changed it otherwise.
 */
export async function requirePublication(
  driveId: DriveId,
  person: string,
): Promise<PublicationDocument> {
  const found = await findPublication(driveId);
  if (!found) throw refusal(new NotSetUp());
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
  const publication = await readFor(request, Publication, found.header.id);
  const actor = publication?.state.global.members.find((one) => one.id === id);
  if (!publication || !actor) {
    throw problem(
      "NOT_A_MEMBER",
      `You aren't a member of this publication. ${askToBeAdded(request)}`,
    );
  }
  // The reactor goes by the group, and the API must never allow more.
  if (!(await peopleIn(groupsIn(found), actor.role)).includes(id)) {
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
  return withLock(publicationLock(id), async () =>
    task(await requireMember(subgraph, request, driveId)),
  );
}
