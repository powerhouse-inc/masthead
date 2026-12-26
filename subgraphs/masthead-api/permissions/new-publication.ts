/**
 * Making a publication: its three groups, the publication and the drive, each of
 * them closed before it exists, and then their places in the drive. The drive is
 * new as well. One that somebody else has made was open to everyone at first.
 */
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import { groupDocumentType } from "document-model";
import { createHash } from "node:crypto";
import { Publication } from "../../../document-models/publication/index.js";
import { logFailure, problem } from "../errors.js";
import { write } from "../writes.js";
import { erase, existing, ifNotGone, isDeleted } from "./by-id.js";
import {
  forget,
  idOf,
  isMarked,
  isRemembered,
  makeDocument,
  NOT_IN_USE,
  NotOurs,
  place,
  remember,
  remembered,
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
import { makeGroup } from "./groups.js";
import { ICON } from "./icon.js";
import { policyOf } from "./policy.js";
import { switchboard } from "./switchboard.js";

const PUBLICATION = Publication.documentModel.global.id;

export interface NewPublication {
  /** Whoever creates it, who will be its admin. */
  founder: string;
  /** Random, from the caller. The same one never makes a second publication. */
  origin: string;
  /** The publication's first state, once its drive is known. */
  setUp: (driveId: string) => PublicationDocument["state"]["global"];
  /** Its slug, or another one if somebody has got that in the meantime. */
  slugFor: (name: string, slug: string) => string;
}

/** The ids of a publication, all known from the start. */
interface Plan {
  /** The first group's origin. All others come from it. */
  seed: Origin;
  driveId: DriveId;
  publicationId: string;
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex");

const partOf = ({ nonce, createdAtUtcIso }: Origin, part: string): Origin => ({
  nonce: hash(`${nonce} ${part}`),
  createdAtUtcIso,
});

async function planFrom(seed: Origin): Promise<Plan> {
  return {
    seed,
    driveId: (await idOf(driveDocumentType, partOf(seed, "drive"))) as DriveId,
    publicationId: await idOf(PUBLICATION, partOf(seed, "publication")),
  };
}

/**
 * Makes the publication, or finishes it. The API uses it for nothing before the
 * very last step. Run it for one publication at a time.
 */
export async function makePublication(
  input: NewPublication,
): Promise<Pick<Plan, "driveId" | "publicationId">> {
  // With the founder's address, so that nobody can finish somebody else's.
  const note = `publication:${hash(`${input.founder} ${input.origin}`)}`;
  const begun = await planOf(note);
  if (begun) {
    const isOver =
      (await isFinished(begun.publicationId)) &&
      (await isDeleted(begun.driveId));
    if (!isOver) {
      try {
        return await makeOrCheck(begun, input);
      } catch (error) {
        if (!(error instanceof NotOurs)) throw error;
        await requireUnfinished(await idOf(groupDocumentType, begun.seed));
      }
    }
    await discard(begun, note);
  }
  return make(await begin(note), input);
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
  if (await isWhole(plan)) return plan;
  throw new NotOurs("Parts of it aren't Masthead's any more");
}

/** The ids of the three groups, the one with the notes last. */
const groupsFrom = (seed: Origin): Promise<string[]> =>
  Promise.all(
    [partOf(seed, "authors"), partOf(seed, "editors"), seed].map((origin) =>
      idOf(groupDocumentType, origin),
    ),
  );

/** Whether a publication and all that belongs to it are still Masthead's. */
async function isWhole({ seed, driveId, publicationId }: Plan) {
  const parts = [driveId, publicationId, ...(await groupsFrom(seed))];
  return (await Promise.all(parts.map(isMarked))).every(Boolean);
}

/** What an earlier call has begun, if its first group is complete. */
async function planOf(note: string): Promise<Plan | undefined> {
  const id = await remembered(note);
  if (!id) return undefined;
  if (await isMarked(id)) {
    const first = await ifNotGone(id);
    if (first) {
      const { createdAtUtcIso, sig } = first.header;
      return planFrom({ nonce: sig.nonce, createdAtUtcIso });
    }
  } else await requireUnfinished(id);
  await discardFirst(id, note);
  return undefined;
}

async function begin(note: string): Promise<Plan> {
  const seed = {
    nonce: crypto.randomUUID(),
    createdAtUtcIso: new Date().toISOString(),
  };
  // First of all, so that whatever breaks off is found again.
  const id = await idOf(groupDocumentType, seed);
  await remember(id, NOT_IN_USE);
  await remember(id, note);
  return planFrom(seed);
}

/** Each step does nothing if it is done already. */
async function make(
  plan: Plan,
  { founder, setUp, slugFor }: NewPublication,
): Promise<Plan> {
  const { client, host, permissions } = switchboard();
  const { seed, driveId, publicationId } = plan;
  const groups = {
    admins: await makeGroup("admins", driveId, seed, [founder]),
    editors: await makeGroup("editors", driveId, partOf(seed, "editors")),
    authors: await makeGroup("authors", driveId, partOf(seed, "authors")),
  };
  await makeDocument({
    origin: partOf(seed, "publication"),
    type: PUBLICATION,
    policy: policyOf(PUBLICATION, host.key, groups),
    global: setUp(driveId),
    driveId,
  });
  // It may be from an earlier call, with another name. Until it is finished, its
  // slug is anybody's.
  const publication = await existing<PublicationDocument>(publicationId);
  const { global } = publication.state;
  const name = global.name ?? "";
  const slug = slugFor(name, global.slug ?? "");
  if (slug !== global.slug) {
    const update = Publication.actions.updateSettings({ slug });
    await write({ clients: client }, Publication, publication, [update]);
  }
  await makeDocument({
    origin: partOf(seed, "drive"),
    type: driveDocumentType,
    policy: policyOf(driveDocumentType, host.key, groups),
    global: { name, icon: ICON, nodes: [] },
    preferredEditor: "masthead",
    driveId,
  });
  for (const id of Object.values(groups)) {
    await place(id, groupDocumentType, driveId, false);
  }
  await place(publicationId, PUBLICATION, driveId, true);
  await permissions.grantPermission(driveId, founder, "READ", host.key);
  await forget(groups.admins, NOT_IN_USE);
  await finish(publicationId, driveId);
  return plan;
}

/**
 * Lets only that go on to be deleted which nobody has ever used. The publication
 * with this first group was finished once if the note is gone, whatever else
 * looks wrong.
 */
async function requireUnfinished(first: string): Promise<void> {
  if (await isRemembered(first, NOT_IN_USE)) return;
  throw new NotOurs(`${first} isn't Masthead's any more`);
}

// ── what can't be finished ────────────────────────────────────────────────

/**
 * Deletes what was made, if a crash came in the middle of a document's creation.
 * The id is used up then, and the others name it.
 */
async function discard(
  { seed, driveId, publicationId }: Plan,
  note: string,
): Promise<void> {
  const [authors, editors, first] = await groupsFrom(seed);
  for (const id of [driveId, publicationId, authors, editors]) {
    await discardDocument(id);
  }
  // It leads to the others, so it goes last.
  await discardFirst(first, note);
}

/** Deletes the first group, and forgets that there was a beginning. */
async function discardFirst(id: string, note: string): Promise<void> {
  await discardDocument(id);
  await forget(id, note);
  await forget(id, NOT_IN_USE);
}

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
}
