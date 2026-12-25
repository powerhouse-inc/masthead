/** Making a drive a publication, and keeping that drive closed. */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { Publication } from "../../document-models/publication/index.js";
import {
  mayProtect,
  publicationLock,
  requireCaller,
  requireClosed,
  requireDrive,
} from "./access.js";
import { logFailure, problem } from "./errors.js";
import { withLock } from "./locks.js";
import { createDocument } from "./permissions/create.js";
import {
  driveIsClosed,
  findPublication,
  isDrive,
  writersOf,
  type DriveId,
} from "./permissions/find.js";
import { createGroups, reconcileMembers } from "./permissions/groups.js";
import { publicationPolicy } from "./permissions/policy.js";
import { switchboard } from "./permissions/switchboard.js";
import { MastheadProtection, MastheadSetUpResult } from "./schema.js";
import {
  actions,
  CALL,
  checkedLanguage,
  checkedTimezone,
  freeSlug,
  now,
  SLUGS,
  takenSlugs,
} from "./shared.js";
import { rehearse } from "./writes.js";

// ── the drive ─────────────────────────────────────────────────────────────

/** Why the person can't make this drive a publication, or null if they can. */
export async function whyNotSetUp(
  driveId: DriveId,
  person: string,
): Promise<{ code: string; message: string } | null> {
  if (!(await isDrive(driveId))) {
    return {
      code: "NOT_A_DRIVE",
      message:
        "A publication needs a drive of its own. Open a drive and set it up there.",
    };
  }
  const { authorization, permissions } = switchboard();
  const owner = await permissions.getDocumentOwner(driveId);
  if (owner === person) return null;
  if (owner !== null) {
    return {
      code: "FORBIDDEN",
      message:
        "This drive belongs to someone else. Ask its owner to set up the publication, or create a drive of your own.",
    };
  }
  // Otherwise a drive that people share would go to whoever comes first.
  if (authorization.isSupremeAdmin(person)) return null;
  return {
    code: "FORBIDDEN",
    message:
      "This drive has no owner, so only whoever runs this Switchboard can set it up. Create a drive of your own instead.",
  };
}

/** Closes the drive to everyone who has no grant, or refuses to go on. */
async function protect(driveId: DriveId): Promise<void> {
  try {
    await switchboard().permissions.setDocumentProtection(driveId, true);
    if (await driveIsClosed(driveId)) return;
    throw new Error("it is still open");
  } catch (error) {
    logFailure(`Drive ${driveId} couldn't be protected`, error);
    throw problem(
      "NOT_PROTECTED",
      "The drive couldn't be protected, so nothing was changed in it. Try again in a moment.",
    );
  }
}

/** Names those who can change the drive although only the Switchboard should. */
export async function writersWarning(driveId: DriveId): Promise<string | null> {
  const writers = await writersOf(driveId);
  if (writers.length === 0) return null;
  return `These people can change the drive past Masthead's rules: ${writers.join(", ")}. Ask the drive's owner to take back their right to write.`;
}

// ── setting up ────────────────────────────────────────────────────────────

type SetUp = Parameters<typeof actions.setUp>[0];

/**
 * Creates the drive's publication, always as a new document. Nothing that is
 * in the drive already is used: while it was open, anyone could put it there.
 */
async function createPublication(
  driveId: DriveId,
  input: Omit<SetUp, "driveId" | "slug" | "at">,
): Promise<string> {
  return withLock(SLUGS, async () => {
    const slug = freeSlug(input.name, await takenSlugs());
    // Refused input must not leave a protected drive or lone groups behind.
    const { state } = rehearse(
      Publication,
      Publication.utils.createDocument(),
      [actions.setUp({ ...input, driveId, slug, at: now() })],
    );
    await protect(driveId);
    const { host, permissions } = switchboard();
    // Not more than that, even for the drive's owner.
    await permissions.grantPermission(
      driveId,
      input.owner.id,
      "READ",
      input.owner.id,
    );
    const groups = await createGroups(driveId, input.owner.id);
    return createDocument({
      type: Publication.documentModel.global.id,
      name: input.name.trim(),
      listed: true,
      policy: publicationPolicy(host.key, groups),
      global: state.global,
      driveId,
    });
  });
}

export const setUpEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.mutation("mastheadSetUp", {
    description:
      "Protects a drive and makes it a publication, with the caller as its admin. For the drive's owner. Changes nothing if it is a publication already.",
    args: {
      ...CALL,
      name: ph.String({ required: true }),
      timezone: ph.String({
        required: true,
        description: "An IANA name, such as Europe/Berlin.",
      }),
      language: ph.String({
        required: true,
        description: "A language code, such as en or de-DE.",
      }),
      yourName: ph.String({
        required: true,
        description: "The name that the other members will see.",
      }),
    },
    type: ph.ref(MastheadSetUpResult, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const person = requireCaller(request, "set up a publication");
      const driveId = await requireDrive(subgraph, request, args.driveId);
      return withLock(publicationLock(driveId), async () => {
        const reason = await whyNotSetUp(driveId, person);
        if (reason) throw problem(reason.code, reason.message);
        const existing = await findPublication(driveId);
        if (existing) await requireClosed(driveId, person);
        const publicationId =
          existing?.header.id ??
          (await createPublication(driveId, {
            name: args.name,
            timezone: checkedTimezone(args.timezone),
            language: checkedLanguage(args.language),
            owner: { id: person, name: checkedOwnName(args.yourName) },
          }));
        return { publicationId, warning: await writersWarning(driveId) };
      });
    },
  }),

  schema.mutation("mastheadProtectDrive", {
    description:
      "Protects a publication's drive again after somebody has opened it. For the drive's owner or an admin of the Switchboard.",
    args: CALL,
    type: ph.ref(MastheadProtection, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const person = requireCaller(request, "protect a drive");
      const driveId = await requireDrive(subgraph, request, args.driveId);
      return withLock(publicationLock(driveId), async () => {
        // An admin of the publication isn't enough. Whoever has opened the
        // drive may have changed who that is.
        if (!(await mayProtect(driveId, person))) {
          throw problem(
            "FORBIDDEN",
            "Only the drive's owner, or whoever runs this Switchboard, can protect it. Ask one of them.",
          );
        }
        await protect(driveId);
        const publication = await findPublication(driveId);
        if (publication) await reconcileMembers(publication.header.id);
        return { protected: true, warning: await writersWarning(driveId) };
      });
    },
  }),
];

function checkedOwnName(name: string): string {
  const trimmed = name.trim();
  if (trimmed) return trimmed;
  throw problem(
    "BLANK_NAME",
    "Enter your name, so the others know who you are.",
  );
}
