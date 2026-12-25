/** Setting up a publication, finding out who one is in it, and joining it. */
import type {
  BaseSubgraph,
  Context,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { Publication } from "../../document-models/publication/index.js";
import {
  checksIdentity,
  findPublication,
  isOpenToEveryone,
  isSetUp,
  permissionsOf,
  publicationLock,
  requireCaller,
  requirePublication,
  requireRead,
  requireWrite,
  resolveDrive,
  type DriveId,
  type Member,
  type PublicationDocument,
} from "./access.js";
import { isAnswer, logFailure, problem } from "./errors.js";
import { withLock } from "./locks.js";
import {
  MastheadFeatures,
  MastheadMe,
  MastheadMember,
  MastheadSetUpResult,
} from "./schema.js";
import {
  actions,
  CALL,
  checkedLanguage,
  checkedTimezone,
  freeSlug,
  now,
  SLUGS,
  takenSlugs,
  type Call,
} from "./shared.js";
import { rehearse, write } from "./writes.js";

/** The name of who sets up or joins. */
function checkedOwnName(name: string | null | undefined): string {
  const trimmed = name?.trim();
  if (trimmed) return trimmed;
  throw problem(
    "BLANK_NAME",
    "Enter your name, so the others know who you are.",
  );
}

// ── who can read the drive ────────────────────────────────────────────────

/**
 * Closes an open drive to everyone but the person who sets it up. Returns why
 * not, if that isn't possible.
 */
async function makePrivate(
  subgraph: BaseSubgraph,
  driveId: DriveId,
  person: string,
): Promise<string | undefined> {
  const permissions = permissionsOf(subgraph);
  if (!permissions) return undefined;
  if (!(await isOpenToEveryone(subgraph, driveId))) return undefined;
  try {
    const grants = await permissions.getDocumentPermissions(driveId);
    // Everyone may write to an open drive. That alone must not let a stranger
    // take over a drive that has an owner or an admin.
    const manages = await subgraph.authorizationService.canManage(
      driveId,
      person,
    );
    const managed =
      (await permissions.getDocumentOwner(driveId)) !== null ||
      grants.some(({ permission }) => permission === "ADMIN");
    if (managed && !manages) {
      return "The drive belongs to someone else, and only its owner can protect it. Until then, everyone can read and change it.";
    }
    // First the grant: a protected drive that lets nobody in helps no one.
    await permissions.grantPermission(driveId, person, "ADMIN", person);
    await permissions.setDocumentProtection(driveId, true);
    return undefined;
  } catch (error) {
    logFailure(`Drive ${driveId} couldn't be protected`, error);
    return "The drive couldn't be protected, so everyone can read and change it. Ask whoever runs this Switchboard to protect it.";
  }
}

/** Whether everyone can read the drive, and why. */
async function openness(
  subgraph: BaseSubgraph,
  driveId: DriveId,
  why?: string,
): Promise<{ openToEveryone: boolean; reason: string | null }> {
  if (!(await isOpenToEveryone(subgraph, driveId))) {
    return { openToEveryone: false, reason: null };
  }
  return {
    openToEveryone: true,
    reason: !checksIdentity(subgraph)
      ? "This Switchboard doesn't check who people are, so everyone who reaches it can read and change the drive."
      : (why ??
        "The drive isn't protected, so everyone can read and change it. Ask whoever runs this Switchboard to protect it."),
  };
}

// ── setting up and joining ────────────────────────────────────────────────

const DRIVE_TYPES = ["powerhouse/document-drive", "powerhouse/reactor-drive"];

/** Adds a publication to the drive that isn't set up yet. */
async function addBlank(
  { clients }: Context,
  driveId: DriveId,
  name: string,
): Promise<PublicationDocument> {
  const type = Publication.documentModel.global.id;
  const document = await clients.read.newDocument(type, { name });
  if (!Publication.utils.isDocumentOfType(document)) {
    throw new Error("The Switchboard made something else than a publication");
  }
  const added = await clients.write.drives.addFile(driveId, document);
  await added.readable;
  return document;
}

/** Creates the drive's publication, or finishes one that was left blank. */
async function createPublication(
  { request, subgraph }: Call,
  driveId: DriveId,
  blank: PublicationDocument | undefined,
  input: Omit<Parameters<typeof actions.setUp>[0], "slug" | "at">,
  isPrivate: boolean,
) {
  const { read } = request.clients;
  const { header } = await read.get(driveId);
  if (!DRIVE_TYPES.includes(header.documentType)) {
    throw problem(
      "NOT_A_DRIVE",
      "A publication needs a drive of its own. Open a drive and set it up there.",
    );
  }
  return withLock(SLUGS, async () => {
    const slug = freeSlug(input.name, await takenSlugs(read, blank?.header.id));
    const setUp = [actions.setUp({ ...input, slug, at: now() })];
    // Refused input must not leave a protected drive or a blank document.
    rehearse(Publication, blank ?? Publication.utils.createDocument(), setUp);

    // Before anything is in the drive.
    const why = isPrivate
      ? await makePrivate(subgraph, driveId, input.owner.id)
      : undefined;
    const publication = blank ?? (await addBlank(request, driveId, input.name));
    await write(request, Publication, publication, setUp);
    return { publicationId: publication.header.id, why };
  });
}

/** Why someone who can read the drive can't join by themselves, if so. */
async function whyNotJoin(subgraph: BaseSubgraph, driveId: DriveId) {
  // Members spend the AI budget, and a stranger can read an open drive.
  return checksIdentity(subgraph) && (await isOpenToEveryone(subgraph, driveId))
    ? "This drive is open to everyone, so nobody can join by themselves. Ask an admin of the publication to add you."
    : null;
}

const toMember = ({ id, name, role }: Member["actor"]) => ({ id, name, role });

/** Whether the caller is a member, may become one or may set up. */
async function whoAmI({ args, request, subgraph }: Call) {
  const nobody = { member: null, maySetUp: false, mayJoin: false };
  try {
    const id = requireCaller(
      subgraph,
      request,
      args.me?.id,
      "work on this publication",
    );
    const driveId = await resolveDrive(subgraph, request, args.driveId);
    await requireRead(subgraph, request, driveId);
    const publication = await findPublication(request.clients.read, driveId);
    if (!publication || !isSetUp(publication)) {
      await requireWrite(subgraph, request, driveId);
      return { ...nobody, maySetUp: true, reason: null };
    }
    const member = publication.state.global.members.find(
      (one) => one.id === id,
    );
    if (member) return { ...nobody, member: toMember(member), reason: null };
    const reason = await whyNotJoin(subgraph, driveId);
    return { ...nobody, mayJoin: reason === null, reason };
  } catch (error) {
    if (!isAnswer(error)) throw error;
    return { ...nobody, reason: error.message };
  }
}

export const setUpEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.query("mastheadFeatures", {
    description: "What this Switchboard can do.",
    type: ph.ref(MastheadFeatures, { required: true }),
    resolve: ({ subgraph }) => ({
      checksIdentity: checksIdentity(subgraph),
    }),
  }),

  schema.query("mastheadMe", {
    description:
      "Who the caller is in a drive's publication, and whether they may join it or set one up.",
    args: CALL,
    type: ph.ref(MastheadMe, { required: true }),
    resolve: whoAmI,
  }),

  schema.mutation("mastheadSetUp", {
    description:
      "Makes a drive a publication, with the caller as its admin. Returns the publication it has if there is one, and changes nothing then.",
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
      private: ph.Boolean({
        defaultValue: true,
        description:
          "Whether to protect an open drive, so that only its owner and the people added to it can open it.",
      }),
    },
    type: ph.ref(MastheadSetUpResult, { required: true }),
    resolve: async (call) => {
      const { args, request, subgraph } = call;
      const person = requireCaller(
        subgraph,
        request,
        args.me?.id,
        "set up a publication",
      );
      const driveId = await resolveDrive(subgraph, request, args.driveId);
      return withLock(publicationLock(driveId), async () => {
        await requireWrite(subgraph, request, driveId);
        const existing = await findPublication(request.clients.read, driveId);
        if (existing && isSetUp(existing)) {
          return {
            publicationId: existing.header.id,
            ...(await openness(subgraph, driveId)),
          };
        }
        const { publicationId, why } = await createPublication(
          call,
          driveId,
          existing,
          {
            name: args.name,
            timezone: checkedTimezone(args.timezone),
            language: checkedLanguage(args.language),
            owner: { id: person, name: checkedOwnName(args.me?.name) },
          },
          args.private !== false,
        );
        return { publicationId, ...(await openness(subgraph, driveId, why)) };
      });
    },
  }),

  schema.mutation("mastheadJoin", {
    description:
      "Makes the caller, who can read the drive, an author. Changes nothing for a member.",
    args: CALL,
    type: ph.ref(MastheadMember, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const to = "join this publication";
      const id = requireCaller(subgraph, request, args.me?.id, to);
      const driveId = await resolveDrive(subgraph, request, args.driveId);
      return withLock(publicationLock(driveId), async () => {
        const publication = await requirePublication(
          subgraph,
          request,
          driveId,
        );
        const { members } = publication.state.global;
        const member = members.find((one) => one.id === id);
        if (member) return toMember(member);
        const reason = await whyNotJoin(subgraph, driveId);
        if (reason) throw problem("JOIN_CLOSED", reason);
        const name = checkedOwnName(args.me?.name);
        const role = "AUTHOR";
        await write(request, Publication, publication, [
          actions.addMember({ id, name, role, at: now() }),
        ]);
        return { id, name, role } as const;
      });
    },
  }),
];
