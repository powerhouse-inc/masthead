/** Making a drive a publication, and closing that drive for good. */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { Publication } from "../../document-models/publication/index.js";
import { NotSetUp } from "../../document-models/publication/v1/errors.js";
import {
  mayProtect,
  publicationLock,
  requireCaller,
  requireClosed,
  requireDrive,
  requireMember,
  requirePublication,
  requireRole,
} from "./access.js";
import { problem, refusal } from "./errors.js";
import { withLock } from "./locks.js";
import { createDocument, place } from "./permissions/create.js";
import {
  handOver,
  linkedProblem,
  protect,
  stateOf,
  writersOf,
} from "./permissions/drive.js";
import { findPublication, kindOf, type DriveId } from "./permissions/find.js";
import { createGroups, reconcileMembers } from "./permissions/groups.js";
import { publicationPolicy } from "./permissions/policy.js";
import { switchboard } from "./permissions/switchboard.js";
import { MastheadSetUpResult } from "./schema.js";
import {
  actions,
  CALL,
  checkedLanguage,
  checkedTimezone,
  DONE,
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
  const { isDrive, hasPolicy } = await kindOf(driveId);
  if (!isDrive) {
    return {
      code: "NOT_A_DRIVE",
      message:
        "A publication needs a drive of its own. Open a drive and set it up there.",
    };
  }
  const { authorization, host, permissions } = switchboard();
  const owner = await permissions.getDocumentOwner(driveId);
  if (owner === null) {
    // Otherwise a drive that people share would go to whoever comes first.
    if (!authorization.isSupremeAdmin(person)) {
      return {
        code: "FORBIDDEN",
        message:
          "This drive has no owner, so only whoever runs this Switchboard can set it up. Create a drive of your own instead.",
      };
    }
  } else if (
    owner !== person &&
    !(owner === host.key.toLowerCase() && (await hasBegun(driveId, person)))
  ) {
    return {
      code: "FORBIDDEN",
      message:
        "This drive belongs to someone else. Ask its owner to set up the publication, or create a drive of your own.",
    };
  }
  if (hasPolicy) {
    // While a drive is open, anybody can do that, and change it later on.
    return {
      code: "DRIVE_HAS_RULES",
      message:
        "Somebody has given this drive rules of its own, which could shut Masthead out. Create a new drive, and set up the publication there.",
    };
  }
  if ((await stateOf(driveId)) !== "linked") return null;
  const { message } = await linkedProblem(driveId, person);
  return { code: "DRIVE_LINKED", message };
}

/**
 * Whether it was this person who handed the drive over, before the set-up broke
 * off. Their right to read it then comes from the Switchboard's key, with which
 * nobody else can give any.
 */
async function hasBegun(driveId: DriveId, person: string): Promise<boolean> {
  const { host, permissions } = switchboard();
  const grants = await permissions.getDocumentPermissions(driveId);
  return grants.some(
    ({ userAddress, grantedBy }) =>
      userAddress === person && grantedBy === host.key.toLowerCase(),
  );
}

/** Names those who can change the drive although only the Switchboard should. */
export async function writersWarning(driveId: DriveId): Promise<string | null> {
  const writers = await writersOf(driveId);
  if (writers.length === 0) return null;
  return `These people can change the drive past Masthead's rules: ${writers.join(", ")}. Ask whoever runs this Switchboard why. The next change of members takes that right away.`;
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
    const { host, permissions } = switchboard();
    const { id } = input.owner;
    await protect(driveId, id);
    // Before the drive is handed over, so that `hasBegun` knows them again.
    await permissions.grantPermission(driveId, id, "READ", host.key);
    await handOver(driveId, (address) => address === id);
    const groups = await createGroups(driveId, id);
    return createDocument({
      type: Publication.documentModel.global.id,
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
      "Makes a drive a publication, with the caller as its admin. For the drive's owner. From then on the drive belongs to Masthead, which decides alone who may open it: the caller is no longer its owner, and can't share or delete it any more. Only an admin of the Switchboard could give it back. Changes nothing if the drive is a publication already.",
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
      handOverDrive: ph.Boolean({
        required: true,
        description:
          "Has to be true: the caller agrees that the drive then belongs to Masthead. Tell them before.",
      }),
    },
    type: ph.ref(MastheadSetUpResult, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const person = requireCaller(request, "set up a publication");
      const driveId = await requireDrive(subgraph, request, args.driveId);
      return withLock(publicationLock(driveId), async () => {
        const existing = await findPublication(driveId);
        if (existing) {
          const member = await requireMember(subgraph, request, driveId);
          requireRole(member, "manageMembers");
          // The set-up may have broken off just before its last step.
          await place(existing, driveId, true);
          return { publicationId: existing.header.id };
        }
        const reason = await whyNotSetUp(driveId, person);
        if (reason) throw problem(reason.code, reason.message);
        if (!args.handOverDrive) {
          throw problem(
            "HAND_OVER_NEEDED",
            "In a publication, Masthead alone decides who may open the drive, so you have to hand the drive over to it. Agree to that, and try again.",
          );
        }
        const publicationId = await createPublication(driveId, {
          name: args.name,
          timezone: checkedTimezone(args.timezone),
          language: checkedLanguage(args.language),
          owner: { id: person, name: checkedOwnName(args.yourName) },
        });
        // A link that waited in a queue since the drive was open could be there
        // by now.
        await requireClosed(driveId, person);
        return { publicationId };
      });
    },
  }),

  schema.mutation("mastheadProtectDrive", {
    description:
      "Protects a publication's drive again, after an admin of the Switchboard has opened it or given it away. For admins of the Switchboard only.",
    args: CALL,
    type: DONE,
    resolve: async ({ args, request, subgraph }) => {
      const person = requireCaller(request, "protect a drive");
      const driveId = await requireDrive(subgraph, request, args.driveId);
      if (!mayProtect(person)) {
        throw problem(
          "FORBIDDEN",
          "Only whoever runs this Switchboard can protect the drive again. Ask them.",
        );
      }
      return withLock(publicationLock(driveId), async () => {
        // Any other drive is none of Masthead's business.
        const publication = await findPublication(driveId);
        if (!publication) throw refusal(new NotSetUp());
        const { members } = publication.state.global;
        await protect(driveId, person);
        await handOver(driveId, (address) =>
          members.some(({ id }) => id === address),
        );
        await requirePublication(driveId);
        await reconcileMembers(publication.header.id);
        return true;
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
