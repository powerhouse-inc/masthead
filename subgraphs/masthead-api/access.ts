/**
 * Who is calling, and what they may do. The API writes documents as the
 * Switchboard itself, so nothing after these checks stops anyone: every
 * resolver starts here.
 */
import {
  AuthorizationPolicy,
  type BaseSubgraph,
  type Context,
  type DocumentPermissionService,
} from "@powerhousedao/reactor-api";
import type { DocumentOf } from "document-model";
import { Publication } from "../../document-models/publication/index.js";
import { NotSetUp } from "../../document-models/publication/v1/errors.js";
import { can, type Action, type Role } from "../../lib/roles.js";
import { isAnswer, problem, refusal } from "./errors.js";
import { withLock } from "./locks.js";

export type PublicationDocument = DocumentOf<typeof Publication>;

/** A drive's own id, never a slug: grants and locks go by it. */
export type DriveId = Awaited<
  ReturnType<BaseSubgraph["resolveCanonicalDocumentId"]>
>;

/** A person at work on a publication. */
export interface Member {
  actor: { id: string; name: string; role: Role };
  publication: PublicationDocument;
  drive: { id: DriveId };
}

const ADDRESS = /^0x[0-9a-f]{40}$/i;

export const isAddress = (id: string) => ADDRESS.test(id);

/** One person has one id, however their wallet address is written. */
export function personId(id: string): string {
  const trimmed = id.trim();
  return isAddress(trimmed) ? trimmed.toLowerCase() : trimmed;
}

// ── who is calling ────────────────────────────────────────────────────────

/** Whether this Switchboard checks who people are. */
export const checksIdentity = (subgraph: BaseSubgraph) =>
  subgraph.authorizationService.config.policy !== AuthorizationPolicy.OPEN;

/**
 * The caller's id: their signed-in address. The id they claim counts only on a
 * Switchboard without sign-in, as in local development.
 */
export function callerId(
  subgraph: BaseSubgraph,
  request: Context,
  claimed: string | null | undefined,
): string | undefined {
  if (request.user?.address) return personId(request.user.address);
  if (checksIdentity(subgraph)) return undefined;
  return personId(claimed ?? "") || undefined;
}

/** The caller's id, or a request to sign in, "to" do something. */
export function requireCaller(
  subgraph: BaseSubgraph,
  request: Context,
  claimed: string | null | undefined,
  to: string,
): string {
  const id = callerId(subgraph, request, claimed);
  if (id !== undefined) return id;
  throw problem(
    "UNAUTHENTICATED",
    checksIdentity(subgraph)
      ? `Sign in to ${to}.`
      : `Choose a name to ${to}, so the others know who you are.`,
  );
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

const CLOSED = "You can't open this drive. Ask its owner to share it with you.";

/** The id of the drive that the caller names. This checks no access. */
export const resolveDrive = (
  subgraph: BaseSubgraph,
  request: Context,
  driveId: string,
): Promise<DriveId> =>
  allowed(subgraph.resolveCanonicalDocumentId(driveId, request), CLOSED);

export async function requireRead(
  subgraph: BaseSubgraph,
  request: Context,
  driveId: DriveId,
): Promise<void> {
  await allowed(subgraph.assertCanRead(driveId, request), CLOSED);
}

export async function requireWrite(
  subgraph: BaseSubgraph,
  request: Context,
  driveId: DriveId,
): Promise<void> {
  await requireRead(subgraph, request, driveId);
  await allowed(
    subgraph.assertCanWrite(driveId, request),
    "You can't change this drive. Ask its owner to set up the publication, or to let you change the drive.",
  );
}

/** Whether people can read the drive without even signing in. */
export const isOpenToEveryone = (subgraph: BaseSubgraph, driveId: DriveId) =>
  subgraph.authorizationService.canRead(driveId, undefined);

/** The drives' grants, where this Switchboard enforces them. */
export const permissionsOf = (
  subgraph: BaseSubgraph,
): DocumentPermissionService | undefined =>
  subgraph.authorizationService.config.policy ===
  AuthorizationPolicy.DOCUMENT_PERMISSIONS
    ? subgraph.documentPermissionService
    : undefined;

// ── the publication ───────────────────────────────────────────────────────

/** Every publication in a drive, or on this Switchboard. For the API's eyes. */
export async function findPublications(
  read: Context["clients"]["read"],
  driveId?: DriveId,
): Promise<PublicationDocument[]> {
  const found: PublicationDocument[] = [];
  let page = await read.find({
    type: Publication.documentModel.global.id,
    parentId: driveId,
  });
  for (;;) {
    found.push(...page.results.filter(Publication.utils.isDocumentOfType));
    if (!page.next) return found;
    page = await page.next();
  }
}

/** The drive's publication: the oldest one, should there be a second. */
export async function findPublication(
  read: Context["clients"]["read"],
  driveId: DriveId,
): Promise<PublicationDocument | undefined> {
  const age = ({ header }: PublicationDocument) =>
    `${header.createdAtUtcIso} ${header.id}`;
  return (await findPublications(read, driveId)).sort((a, b) =>
    age(a) < age(b) ? -1 : 1,
  )[0];
}

export const isSetUp = (publication: PublicationDocument) =>
  publication.state.global.name != null;

/** The publication of a drive that the caller may read, if it is set up. */
export async function requirePublication(
  subgraph: BaseSubgraph,
  request: Context,
  driveId: DriveId,
): Promise<PublicationDocument> {
  await requireRead(subgraph, request, driveId);
  const publication = await findPublication(request.clients.read, driveId);
  if (publication && isSetUp(publication)) return publication;
  throw refusal(new NotSetUp());
}

// ── the member ────────────────────────────────────────────────────────────

/**
 * The caller as a member of the drive's publication, or the reason they can't
 * work on it. `claimed` is the id they say they have, see {@link callerId}.
 */
export async function requireMember(
  subgraph: BaseSubgraph,
  request: Context,
  driveId: string,
  claimed: string | null | undefined,
): Promise<Member> {
  const id = requireCaller(
    subgraph,
    request,
    claimed,
    "work on this publication",
  );
  const drive = { id: await resolveDrive(subgraph, request, driveId) };
  const publication = await requirePublication(subgraph, request, drive.id);
  const actor = publication.state.global.members.find((one) => one.id === id);
  if (!actor) {
    throw problem(
      "NOT_A_MEMBER",
      "You aren't a member of this publication. Join it, or ask an admin to add you.",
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
  claimed: string | null | undefined,
  task: (member: Member) => Promise<T>,
): Promise<T> {
  requireCaller(subgraph, request, claimed, "work on this publication");
  const id = await resolveDrive(subgraph, request, driveId);
  return withLock(publicationLock(id), async () =>
    task(await requireMember(subgraph, request, driveId, claimed)),
  );
}
