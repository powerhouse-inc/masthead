/**
 * Setting up a publication, joining it, and changing its settings, members,
 * slots, presets and channels.
 */
import type {
  BaseSubgraph,
  Context,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph, type ActionOf } from "document-model";
import { randomUUID } from "node:crypto";
import { Publication } from "../../document-models/publication/index.js";
import {
  ChannelNotFound,
  PresetNotFound,
  SlotNotFound,
} from "../../document-models/publication/v1/errors.js";
import { moduleById } from "../../integrations/registry.js";
import type { IntegrationModule } from "../../integrations/types.js";
import type { Action } from "../../lib/roles.js";
import {
  checksIdentity,
  findPublication,
  findPublications,
  isAddress,
  isOpenToEveryone,
  isSetUp,
  permissionsOf,
  personId,
  publicationLock,
  requireCaller,
  requireMember,
  requirePublication,
  requireRead,
  requireRole,
  requireWrite,
  resolveDrive,
  withMember,
  type DriveId,
  type Member,
  type PublicationDocument,
} from "./access.js";
import { isAnswer, logFailure, problem, refusal } from "./errors.js";
import { withLock } from "./locks.js";
import {
  MastheadCaller,
  MastheadChannelUse,
  MastheadDestinationInput,
  MastheadMe,
  MastheadMember,
  MastheadRole,
  MastheadSetUpResult,
} from "./schema.js";
import { rehearse, write } from "./writes.js";

const { actions } = Publication;

type PublicationAction = ActionOf<typeof Publication>;

/** What every resolver here gets, whatever else it takes. */
interface Call {
  args: {
    driveId: string;
    me?: { id?: string | null; name?: string | null } | null;
  };
  request: Context;
  subgraph: BaseSubgraph;
}

const now = () => new Date().toISOString();

// ── checks on what people type ────────────────────────────────────────────

function checkedTimezone(timezone: string): string {
  try {
    // An offset such as +02:00 passes as well, but knows no summer time.
    if (/^[+-]/.test(timezone)) throw new RangeError();
    new Intl.DateTimeFormat("en", { timeZone: timezone });
    return timezone;
  } catch {
    throw problem(
      "UNKNOWN_TIMEZONE",
      "This time zone isn't known. Choose one such as Europe/Berlin.",
    );
  }
}

/** The language in its usual spelling, such as `de-DE`. */
function checkedLanguage(language: string): string {
  try {
    return Intl.getCanonicalLocales(language)[0];
  } catch {
    throw problem(
      "UNKNOWN_LANGUAGE",
      "This language isn't known. Choose one by its code, such as en or de-DE.",
    );
  }
}

/** The name of who sets up or joins. */
function checkedOwnName(name: string | null | undefined): string {
  const trimmed = name?.trim();
  if (trimmed) return trimmed;
  throw problem(
    "BLANK_NAME",
    "Enter your name, so the others know who you are.",
  );
}

/** The id of someone whom an admin names. */
function checkedPersonId(subgraph: BaseSubgraph, id: string): string {
  const person = personId(id);
  if (isAddress(person)) return person;
  if (person && !checksIdentity(subgraph)) return person;
  throw problem(
    "INVALID_ADDRESS",
    "Enter the person's wallet address: 0x, then 40 digits and letters from a to f.",
  );
}

/** Where a hand-off channel's posts will be. Pasted links are compared with it. */
function checkedAddress(address: string): string {
  const url = URL.parse(address.trim());
  if (url?.protocol !== "https:") {
    throw problem(
      "INVALID_ADDRESS",
      "Enter the full address of your page there, starting with https://.",
    );
  }
  if (url.username || url.password) {
    throw problem(
      "INVALID_ADDRESS",
      "The address contains a user name or password. Take it out and try again.",
    );
  }
  // What follows ? or # isn't part of the place, and can hold a token.
  return url.origin + url.pathname.replace(/\/+$/, "");
}

function checkedModule(moduleId: string): IntegrationModule {
  const module = moduleById(moduleId.trim());
  if (module) return module;
  throw problem(
    "UNKNOWN_MODULE",
    "There is no such integration here. Choose one from the list.",
  );
}

/** Settings of a channel, each key once. They are public, never a secret. */
export function checkedSettings(
  settings: { key: string; value: string }[],
): { key: string; value: string }[] {
  const seen = new Set<string>();
  return settings.map(({ key: typed, value }) => {
    const key = typed.trim();
    if (!key) throw problem("BLANK_SETTING", "Each setting needs a name.");
    if (seen.has(key)) {
      throw problem(
        "DUPLICATE_SETTING",
        `The setting "${key}" is given twice. Keep one of them.`,
      );
    }
    seen.add(key);
    return { key, value };
  });
}

// ── slugs ─────────────────────────────────────────────────────────────────

const SLUG_LENGTH = 60;

/** Held while a slug is compared with all others and then stored. */
const SLUGS = "publication-slugs";

async function takenSlugs(read: Context["clients"]["read"], exceptId?: string) {
  const others = (await findPublications(read)).filter(
    ({ header }) => header.id !== exceptId,
  );
  return new Set(others.map(({ state }) => state.global.slug));
}

function slugFrom(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("ß", "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-/, "");
  return cut(slug, SLUG_LENGTH) || "publication";
}

const cut = (slug: string, length: number) =>
  slug.slice(0, length).replace(/-$/, "");

function freeSlug(name: string, taken: ReadonlySet<unknown>): string {
  const slug = slugFrom(name);
  let free = slug;
  for (let n = 2; taken.has(free); n++) {
    const suffix = `-${n}`;
    free = cut(slug, SLUG_LENGTH - suffix.length) + suffix;
  }
  return free;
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

/** Lets the person read the drive. Returns how to undo that. */
async function grantRead(
  subgraph: BaseSubgraph,
  driveId: DriveId,
  person: string,
  grantedBy: string,
): Promise<() => Promise<void>> {
  const permissions = permissionsOf(subgraph);
  // A new grant replaces the old one, so it could take WRITE away.
  if (!permissions || (await grantOf(subgraph, driveId, person))) {
    return () => Promise.resolve();
  }
  await permissions.grantPermission(driveId, person, "READ", grantedBy);
  return () => permissions.revokePermission(driveId, person);
}

/** Takes back read access, and nothing that lets the person do more. */
async function revokeRead(
  subgraph: BaseSubgraph,
  driveId: DriveId,
  person: string,
): Promise<void> {
  if ((await grantOf(subgraph, driveId, person)) !== "READ") return;
  await permissionsOf(subgraph)?.revokePermission(driveId, person);
}

/** The person's grant on the drive, from the database and not from a cache. */
async function grantOf(
  subgraph: BaseSubgraph,
  driveId: DriveId,
  person: string,
) {
  const grants = await permissionsOf(subgraph)?.getDocumentPermissions(driveId);
  return grants?.find(({ userAddress }) => userAddress === person)?.permission;
}

/** Runs a change of someone's access, or says that nothing has changed. */
async function changeAccess<T>(change: Promise<T>, message: string) {
  try {
    return await change;
  } catch (error) {
    logFailure("A person's access to a drive couldn't be changed", error);
    throw problem("ACCESS_UNCHANGED", message);
  }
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

// ── changing it ───────────────────────────────────────────────────────────

/** Runs the task for a member whose role allows the action. */
const asMember = <T>(
  { args, request, subgraph }: Call,
  needs: Action,
  task: (member: Member) => Promise<T>,
): Promise<T> =>
  withMember(subgraph, request, args.driveId, args.me?.id, async (member) => {
    requireRole(member, needs);
    return task(member);
  });

/** Applies actions to the publication, for a member whose role allows it. */
const change = (
  call: Call,
  needs: Action,
  build: (publication: PublicationDocument) => PublicationAction[],
): Promise<boolean> =>
  asMember(call, needs, async ({ publication }) => {
    await write(call.request, Publication, publication, build(publication));
    return true;
  });

/**
 * The id for something to save: a new one, or that of the one it replaces. It
 * must still exist, so saving a slot doesn't bring back a removed one.
 */
function savedId(
  id: string | null | undefined,
  existing: { id: string }[],
  NotFound: typeof SlotNotFound | typeof PresetNotFound,
): string {
  if (id == null) return randomUUID();
  if (existing.some((one) => one.id === id)) return id;
  throw refusal(new NotFound());
}

/** The arguments of every mutation. */
const CALL = {
  driveId: ph.String({ required: true }),
  me: ph.ref(MastheadCaller),
};

const DONE = ph.Boolean({ required: true });

export const publicationEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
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

  // ── members ─────────────────────────────────────────────────────────────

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

  schema.mutation("mastheadAddMember", {
    description:
      "Adds someone, and lets them read the drive where the Switchboard protects it.",
    args: {
      ...CALL,
      id: ph.OID({ required: true, description: "Their wallet address." }),
      name: ph.String({ required: true }),
      role: ph.ref(MastheadRole, { required: true }),
    },
    type: DONE,
    resolve: (call) =>
      asMember(call, "manageMembers", async ({ actor, drive, publication }) => {
        const { args, request, subgraph } = call;
        const id = checkedPersonId(subgraph, args.id);
        const { name, role } = args;
        const add = [actions.addMember({ id, name, role, at: now() })];
        rehearse(Publication, publication, add);
        const undo = await changeAccess(
          grantRead(subgraph, drive.id, id, actor.id),
          "This person wasn't added, because the drive couldn't be shared with them. Try again in a moment.",
        );
        try {
          await write(request, Publication, publication, add);
        } catch (error) {
          await undo();
          throw error;
        }
        return true;
      }),
  }),

  schema.mutation("mastheadSetMemberRole", {
    args: {
      ...CALL,
      id: ph.OID({ required: true }),
      role: ph.ref(MastheadRole, { required: true }),
    },
    type: DONE,
    resolve: (call) =>
      change(call, "manageMembers", () => [
        actions.setMemberRole({
          id: personId(call.args.id),
          role: call.args.role,
        }),
      ]),
  }),

  schema.mutation("mastheadRenameMember", {
    description: "Changes a member's name. Everyone may change their own.",
    args: {
      ...CALL,
      id: ph.OID({ required: true }),
      name: ph.String({ required: true }),
    },
    type: DONE,
    resolve: ({ args, request, subgraph }) =>
      withMember(
        subgraph,
        request,
        args.driveId,
        args.me?.id,
        async (member) => {
          const id = personId(args.id);
          if (id !== member.actor.id) requireRole(member, "manageMembers");
          await write(request, Publication, member.publication, [
            actions.renameMember({ id, name: args.name }),
          ]);
          return true;
        },
      ),
  }),

  schema.mutation("mastheadRemoveMember", {
    description:
      "Removes someone, and takes back their read access to the drive. Someone who may change the drive keeps that.",
    args: { ...CALL, id: ph.OID({ required: true }) },
    type: DONE,
    resolve: (call) =>
      asMember(call, "manageMembers", async ({ drive, publication }) => {
        const remove = [actions.removeMember({ id: personId(call.args.id) })];
        rehearse(Publication, publication, remove);
        // First their access: with it, they could join again.
        await changeAccess(
          revokeRead(call.subgraph, drive.id, personId(call.args.id)),
          "This person wasn't removed, because their access to the drive couldn't be taken back. Try again in a moment.",
        );
        await write(call.request, Publication, publication, remove);
        return true;
      }),
  }),

  // ── settings ────────────────────────────────────────────────────────────

  schema.mutation("mastheadUpdateSettings", {
    description: "Changes the settings that are given, and leaves the others.",
    args: {
      ...CALL,
      name: ph.String(),
      tagline: ph.String(),
      slug: ph.String({
        description: "Part of the blog's address, unique on this Switchboard.",
      }),
      language: ph.String(),
      timezone: ph.String(),
      styleGuide: ph.String(),
    },
    type: DONE,
    resolve: (call) =>
      asMember(call, "manageSettings", async ({ publication }) => {
        const { args, request } = call;
        const update = actions.updateSettings({
          name: args.name,
          tagline: args.tagline,
          slug: args.slug,
          language:
            args.language == null ? null : checkedLanguage(args.language),
          timezone:
            args.timezone == null ? null : checkedTimezone(args.timezone),
          styleGuide: args.styleGuide,
        });
        const save = async () => {
          await write(request, Publication, publication, [update]);
          return true;
        };
        if (args.slug == null) return save();
        return withLock(SLUGS, async () => {
          const { read } = request.clients;
          const taken = await takenSlugs(read, publication.header.id);
          if (!taken.has(args.slug)) return save();
          throw problem(
            "SLUG_TAKEN",
            "This address is taken on this Switchboard. Choose another one.",
          );
        });
      }),
  }),

  schema.mutation("mastheadSetReviewRules", {
    args: {
      ...CALL,
      requiredApprovals: ph.Int({ required: true }),
      allowSelfApproval: ph.Boolean({ required: true }),
    },
    type: DONE,
    resolve: (call) =>
      change(call, "manageSettings", () => [
        actions.setReviewRules({
          requiredApprovals: call.args.requiredApprovals,
          allowSelfApproval: call.args.allowSelfApproval,
        }),
      ]),
  }),

  schema.mutation("mastheadSetAiSettings", {
    description:
      "Changes the AI settings that are given. An empty model goes back to the Switchboard's default.",
    args: {
      ...CALL,
      textModel: ph.String(),
      imageModel: ph.String(),
      videoModel: ph.String(),
      monthlyBudgetUsd: ph.Float(),
    },
    type: DONE,
    resolve: (call) =>
      change(call, "manageSettings", () => [
        actions.setAiSettings({
          textModel: call.args.textModel,
          imageModel: call.args.imageModel,
          videoModel: call.args.videoModel,
          monthlyBudgetUsd: call.args.monthlyBudgetUsd,
        }),
      ]),
  }),

  // ── slots and presets ───────────────────────────────────────────────────

  schema.mutation("mastheadSaveSlot", {
    description:
      "Adds a weekly slot, or replaces the one with the id. Returns its id.",
    args: {
      ...CALL,
      id: ph.OID(),
      weekday: ph.Int({
        required: true,
        description: "1 is Monday, 7 is Sunday.",
      }),
      time: ph.String({
        required: true,
        description: "HH:MM in the publication's time zone.",
      }),
      label: ph.String(),
      presetId: ph.OID(),
    },
    type: ph.OID({ required: true }),
    resolve: (call) =>
      asMember(call, "manageSlots", async ({ publication }) => {
        const { weekday, time, label, presetId } = call.args;
        const { slots } = publication.state.global;
        const id = savedId(call.args.id, slots, SlotNotFound);
        await write(call.request, Publication, publication, [
          actions.saveSlot({ id, weekday, time, label, presetId }),
        ]);
        return id;
      }),
  }),

  schema.mutation("mastheadRemoveSlot", {
    args: { ...CALL, id: ph.OID({ required: true }) },
    type: DONE,
    resolve: (call) =>
      change(call, "manageSlots", () => [
        actions.removeSlot({ id: call.args.id }),
      ]),
  }),

  schema.mutation("mastheadSavePreset", {
    description:
      "Adds a saved set of destinations, or replaces the one with the id. Returns its id.",
    args: {
      ...CALL,
      id: ph.OID(),
      name: ph.String({ required: true }),
      destinations: ph.list(
        ph.ref(MastheadDestinationInput, { required: true }),
        { required: true },
      ),
    },
    type: ph.OID({ required: true }),
    resolve: (call) =>
      asMember(call, "manageSlots", async ({ publication }) => {
        const { name, destinations } = call.args;
        const { presets } = publication.state.global;
        const id = savedId(call.args.id, presets, PresetNotFound);
        await write(call.request, Publication, publication, [
          actions.savePreset({ id, name, destinations }),
        ]);
        return id;
      }),
  }),

  schema.mutation("mastheadRemovePreset", {
    description: "Removes a preset, also from the slots that carry it.",
    args: { ...CALL, id: ph.OID({ required: true }) },
    type: DONE,
    resolve: (call) =>
      change(call, "manageSlots", () => [
        actions.removePreset({ id: call.args.id }),
      ]),
  }),

  // ── channels ────────────────────────────────────────────────────────────

  schema.mutation("mastheadAddChannel", {
    description:
      "Adds a place to post to, and returns its id. A hand-off is ready at once; other channels still have to be connected.",
    args: {
      ...CALL,
      moduleId: ph.String({ required: true }),
      name: ph.String({ required: true }),
      address: ph.String({
        description:
          "For a hand-off: the https address of the page there. Links that people paste later must be on it.",
      }),
    },
    type: ph.OID({ required: true }),
    resolve: (call) =>
      asMember(call, "manageChannels", async ({ publication }) => {
        const { name, address } = call.args;
        const module = checkedModule(call.args.moduleId);
        const id = randomUUID();
        const add = (settings: { key: string; value: string }[]) =>
          actions.saveChannel({
            id,
            moduleId: module.id,
            name,
            settings: checkedSettings(settings),
          });
        let steps: PublicationAction[];
        if (module.delivery.kind === "handoff") {
          const value = checkedAddress(address ?? "");
          steps = [
            add([{ key: "address", value }]),
            actions.setChannelConnection({ id, state: "CONNECTED" }),
          ];
        } else if (address != null) {
          throw problem(
            "ADDRESS_NOT_USED",
            `${module.name} takes no address. Leave it out.`,
          );
        } else steps = [add([])];
        await write(call.request, Publication, publication, steps);
        return id;
      }),
  }),

  schema.mutation("mastheadRenameChannel", {
    args: {
      ...CALL,
      id: ph.OID({ required: true }),
      name: ph.String({ required: true }),
    },
    type: DONE,
    resolve: (call) =>
      change(call, "manageChannels", ({ state }) => {
        const { id, name } = call.args;
        const channel = state.global.channels.find((one) => one.id === id);
        if (!channel) throw refusal(new ChannelNotFound());
        return [actions.saveChannel({ id, moduleId: channel.moduleId, name })];
      }),
  }),

  schema.mutation("mastheadSetChannelEnabled", {
    description: "Switches a channel on or off. It keeps its connection.",
    args: {
      ...CALL,
      id: ph.OID({ required: true }),
      enabled: ph.Boolean({ required: true }),
    },
    type: DONE,
    resolve: (call) =>
      change(call, "manageChannels", () => [
        actions.setChannelEnabled({
          id: call.args.id,
          enabled: call.args.enabled,
        }),
      ]),
  }),

  schema.mutation("mastheadRemoveChannel", {
    description:
      "Removes a channel, also from the presets that use it. See mastheadChannelUse.",
    args: { ...CALL, id: ph.OID({ required: true }) },
    type: DONE,
    resolve: (call) =>
      change(call, "manageChannels", () => [
        actions.removeChannel({ id: call.args.id }),
      ]),
  }),

  schema.query("mastheadChannelUse", {
    description: "What would change if a channel were removed.",
    args: { ...CALL, channelId: ph.OID({ required: true }) },
    type: ph.ref(MastheadChannelUse, { required: true }),
    resolve: async ({ args, request, subgraph }) => {
      const member = await requireMember(
        subgraph,
        request,
        args.driveId,
        args.me?.id,
      );
      requireRole(member, "manageChannels");
      const { presets } = member.publication.state.global;
      const left = rehearse(Publication, member.publication, [
        actions.removeChannel({ id: args.channelId }),
      ]).state.global.presets;
      return {
        presets: presets.flatMap(({ id, name, destinations }) => {
          const after = left.find((preset) => preset.id === id);
          if (after?.destinations.length === destinations.length) return [];
          return [{ id, name, disappears: after === undefined }];
        }),
      };
    },
  }),
];
