/**
 * Making a publication: its three groups, the publication and the drive, each of
 * them closed before it exists, and then their places in the drive. The drive is
 * new as well. One that somebody else has made was open to everyone at first.
 */
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import { groupDocumentType } from "document-model";
import { createHash } from "node:crypto";
import { Publication } from "../../../document-models/publication/index.js";
import { firstFree, giveUpAll } from "../addresses.js";
import { logFailure, problem } from "../errors.js";
import { write } from "../writes.js";
import { byId, erase, existing, isDeleted } from "./by-id.js";
import {
  forget,
  idOf,
  isMarked,
  isRemembered,
  makeDocuments,
  NOT_IN_USE,
  NotOurs,
  place,
  remember,
  remembered,
  requireGrants,
  unmark,
  type Origin,
} from "./create.js";
import {
  finish,
  groupsIn,
  isFinished,
  type DriveId,
  type PublicationDocument,
} from "./find.js";
import { newGroup } from "./groups.js";
import { ICON } from "./icon.js";
import { policyOf, type GroupName, type Groups } from "./policy.js";
import { switchboard } from "./switchboard.js";

const PUBLICATION = Publication.documentModel.global.id;

export interface NewPublication {
  /** Whoever creates it, who will be its admin. */
  founder: string;
  /** Random, from the caller. The same one never makes a second publication. */
  origin: string;
  name: string;
  /** The publication's first state, once its drive and address are known. */
  setUp: (
    driveId: string,
    slug: string,
  ) => PublicationDocument["state"]["global"];
  /** All addresses that go with a name, the best one first. */
  slugsFor: (name: string) => Iterable<string>;
}

/** The ids of a publication, all known from the start. */
interface Plan {
  seed: string;
  driveId: DriveId;
  publicationId: string;
  groups: Groups;
  /** What each of these ids is made of. */
  origins: Record<"drive" | "publication" | GroupName, Origin>;
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * What all ids of a publication come from. It is a secret: whoever knows what an
 * id is made of can make a document with it. A document's header says that of
 * its own id, and must not tell it of the others. So no document has the seed.
 * It is in the permission tables, where `remember` notes it as if it were a
 * document's id.
 */
const newSeed = () => `masthead-seed:${crypto.randomUUID()}:${Date.now()}`;

async function planFrom(seed: string): Promise<Plan> {
  const createdAtUtcIso = new Date(Number(seed.split(":")[2])).toISOString();
  const from = (part: string): Origin => ({
    nonce: hash(`${seed} ${part}`),
    createdAtUtcIso,
  });
  const origins = {
    drive: from("drive"),
    publication: from("publication"),
    admins: from("admins"),
    editors: from("editors"),
    authors: from("authors"),
  };
  return {
    seed,
    driveId: (await idOf(driveDocumentType, origins.drive)) as DriveId,
    publicationId: await idOf(PUBLICATION, origins.publication),
    groups: {
      admins: await idOf(groupDocumentType, origins.admins),
      editors: await idOf(groupDocumentType, origins.editors),
      authors: await idOf(groupDocumentType, origins.authors),
    },
    origins,
  };
}

const partsOf = ({ driveId, publicationId, groups }: Plan): string[] => [
  driveId,
  publicationId,
  ...Object.values(groups),
];

/** So often in one call, if somebody disturbs it. */
const TRIES = 3;

/**
 * Makes the publication, or finishes it. The API uses it for nothing before the
 * very last step. Run it for one publication at a time.
 */
export async function makePublication(
  input: NewPublication,
): Promise<Pick<Plan, "driveId" | "publicationId">> {
  // With the founder's address, so that nobody can finish somebody else's.
  const note = `publication:${hash(`${input.founder} ${input.origin}`)}`;
  for (let tries = 1; ; tries++) {
    const plan = await planFrom(
      (await remembered(note)) ?? (await begin(note)),
    );
    const isOver =
      (await isFinished(plan.publicationId)) && (await isDeleted(plan.driveId));
    if (!isOver) {
      try {
        return await makeOrCheck(plan, input);
      } catch (error) {
        if (!(error instanceof NotOurs) || tries === TRIES) throw error;
        // Without this note it was finished once, whatever looks wrong now.
        if (!(await isRemembered(plan.seed, NOT_IN_USE))) throw error;
      }
    }
    await discard(plan, note);
  }
}

/** Finishes the publication, or makes sure that a finished one can be used. */
async function makeOrCheck(plan: Plan, input: NewPublication): Promise<Plan> {
  if (!(await isFinished(plan.publicationId))) return make(plan, input);
  if (await isDeleted(plan.publicationId)) {
    throw problem(
      "DELETED",
      "This publication was deleted on the Switchboard. Reload the page to create a new one.",
    );
  }
  // Whoever has left it since doesn't get in again by this.
  const marks = await Promise.all(partsOf(plan).map(isMarked));
  if (marks.every(Boolean)) return plan;
  throw new NotOurs("Parts of it aren't Masthead's any more");
}

async function begin(note: string): Promise<string> {
  const seed = newSeed();
  // First of all, so that whatever breaks off is found again, and may go.
  await remember(seed, NOT_IN_USE);
  await remember(seed, note);
  return seed;
}

/** Each step does nothing if it is done already. */
async function make(
  plan: Plan,
  { founder, name: newName, setUp, slugsFor }: NewPublication,
): Promise<Plan> {
  const { client, host, permissions } = switchboard();
  const { seed, driveId, publicationId, groups, origins } = plan;
  // It may be from an earlier call, with another name.
  const known = (await isMarked(publicationId))
    ? await byId<PublicationDocument>(publicationId)
    : undefined;
  const name = known?.state.global.name ?? newName;
  // Until it is finished, its address is anybody's, so that may be gone by now.
  const free = (now?: string | null) =>
    firstFree(plan, now ? before(now, slugsFor(name)) : slugsFor(name));
  const slug = await free(known?.state.global.slug);
  const global = known?.state.global ?? setUp(driveId, slug);
  await makeDocuments([
    newGroup("admins", driveId, origins.admins, [founder]),
    newGroup("editors", driveId, origins.editors),
    newGroup("authors", driveId, origins.authors),
    {
      origin: origins.publication,
      type: PUBLICATION,
      policy: policyOf(PUBLICATION, host.key, groups),
      global,
      driveId,
    },
    {
      origin: origins.drive,
      type: driveDocumentType,
      policy: policyOf(driveDocumentType, host.key, groups),
      global: { name: global.name ?? "", icon: ICON, nodes: [] },
      preferredEditor: "masthead",
      driveId,
    },
  ]);
  await writeSlug(publicationId, slug);
  for (const id of Object.values(groups)) {
    await place(id, groupDocumentType, driveId, false);
  }
  await place(publicationId, PUBLICATION, driveId, true);
  // Not if they have left it: it was finished then, and has lost its note.
  const { members } = (await existing<PublicationDocument>(publicationId)).state
    .global;
  if (members.some(({ id }) => id === founder)) {
    await permissions.grantPermission(driveId, founder, "READ", host.key);
  }
  await requireGrants(partsOf(plan));
  await finish(publicationId, driveId, () => forget(seed, NOT_IN_USE));
  // Up to the last step, somebody could still take it.
  await writeSlug(publicationId, await free(slug));
  return plan;
}

function* before(first: string, rest: Iterable<string>) {
  yield first;
  yield* rest;
}

/** Writes an address into the publication, unless it has that already. */
async function writeSlug(publicationId: string, slug: string): Promise<void> {
  const publication = await existing<PublicationDocument>(publicationId);
  if (publication.state.global.slug === slug) return;
  const { client } = switchboard();
  const update = Publication.actions.updateSettings({ slug });
  await write({ clients: client }, Publication, publication, [update]);
}

// ── what can't be finished ────────────────────────────────────────────────

/**
 * Deletes what was made, if it can't be finished: a crash came in the middle of
 * a document's creation, or somebody has disturbed it. Also what is left of a
 * publication whose drive was deleted.
 */
async function discard(plan: Plan, note: string): Promise<void> {
  for (const id of partsOf(plan)) await discardDocument(id);
  await giveUpAll(plan.publicationId);
  // It leads to them, so it goes last.
  await forget(plan.seed, note);
  await forget(plan.seed, NOT_IN_USE);
}

/** Nobody else can have made a document with such an id: see `newSeed`. */
async function discardDocument(id: string): Promise<void> {
  const { write } = switchboard().client;
  // Before it is gone, so that nobody looks for it in vain after a crash here.
  await unmark(id);
  try {
    if (await write.isDocumentIdTaken(id)) await erase(id);
  } catch (error) {
    // Nobody can use it or see it, so it does no harm.
    logFailure(`Half-made document ${id} couldn't be deleted`, error);
  }
}

/**
 * Deletes the publication and the groups that a deleted drive has left behind.
 * The publication leads to the groups, so it goes last. Whatever fails is done
 * again at the next start.
 */
export async function discardWithDrive(
  publication: PublicationDocument,
): Promise<void> {
  const groups = Object.values(groupsIn(publication));
  for (const id of [...groups, publication.header.id]) await erase(id);
  await giveUpAll(publication.header.id);
}
