/**
 * Making a publication: its three groups, the publication and the drive, each of
 * them closed before it exists, and then their places in the drive. The drive is
 * new as well. One that somebody else has made was open to everyone at first.
 */
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import { groupDocumentType } from "document-model";
import { createHash } from "node:crypto";
import { Publication } from "../../../document-models/publication/index.js";
import { logFailure } from "../errors.js";
import {
  forget,
  idOf,
  isMarked,
  makeDocument,
  NotOurs,
  place,
  remember,
  remembered,
  unmark,
  type Origin,
} from "./create.js";
import { readersOf } from "./drive.js";
import type { DriveId, PublicationDocument } from "./find.js";
import { makeGroup } from "./groups.js";
import { ICON } from "./icon.js";
import { parentsOf } from "./parents.js";
import { drivePolicy, publicationPolicy } from "./policy.js";
import { switchboard } from "./switchboard.js";

const PUBLICATION = Publication.documentModel.global.id;

export interface NewPublication {
  /** Whoever creates it, who will be its admin. */
  founder: string;
  /** Random, from the caller. The same one never makes a second publication. */
  origin: string;
  /** The publication's first state, once its drive is known. */
  setUp: (driveId: string) => PublicationDocument["state"]["global"];
  /** Whether another publication has got its slug in the meantime. */
  isTaken: (slug: string, publicationId: string) => boolean;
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
 * Makes the publication, or finishes it. Nobody can open it before the very last
 * step. Run it for one publication at a time.
 */
export async function makePublication(
  input: NewPublication,
): Promise<Pick<Plan, "driveId" | "publicationId">> {
  // With the founder's address, so that nobody can finish somebody else's.
  const note = `publication:${hash(`${input.founder} ${input.origin}`)}`;
  const begun = await planOf(note);
  if (begun) {
    // It is finished. Whoever has left it since doesn't get in again by this.
    if ((await readersOf(begun.driveId)).size > 0) return begun;
    try {
      return await make(begun, input);
    } catch (error) {
      if (!(error instanceof NotOurs) || (await isPlaced(begun.publicationId)))
        throw error;
      await discard(begun, note);
    }
  }
  return make(await begin(note), input);
}

/** What an earlier call has begun, if its first group is complete. */
async function planOf(note: string): Promise<Plan | undefined> {
  const id = await remembered(note);
  if (!id) return undefined;
  if (await isMarked(id)) {
    const { header } = await switchboard().client.read.get(id);
    const { createdAtUtcIso, sig } = header;
    return planFrom({ nonce: sig.nonce, createdAtUtcIso });
  }
  if (await isPlaced(id)) throw new NotOurs(`${id} isn't Masthead's any more`);
  await discardFirst(id, note);
  return undefined;
}

async function begin(note: string): Promise<Plan> {
  const seed = {
    nonce: crypto.randomUUID(),
    createdAtUtcIso: new Date().toISOString(),
  };
  // First of all, so that whatever breaks off is found again.
  await remember(await idOf(groupDocumentType, seed), note);
  return planFrom(seed);
}

/** Each step does nothing if it is done already. */
async function make(
  plan: Plan,
  { founder, setUp, isTaken }: NewPublication,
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
    policy: publicationPolicy(host.key, groups),
    global: setUp(driveId),
    driveId,
  });
  // It may be from an earlier call, with another name.
  const { state } = await client.read.get<PublicationDocument>(publicationId);
  const { name, slug } = state.global;
  if (slug && isTaken(slug, publicationId)) {
    throw new NotOurs("Its slug is another publication's by now");
  }
  await makeDocument({
    origin: partOf(seed, "drive"),
    type: driveDocumentType,
    policy: drivePolicy(host.key, groups),
    global: { name: name ?? "", icon: ICON, nodes: [] },
    preferredEditor: "masthead",
    driveId,
  });
  // Before anything else, ever: `findPublication` counts on it.
  for (const id of Object.values(groups)) {
    await place(id, groupDocumentType, driveId, false);
  }
  await place(publicationId, PUBLICATION, driveId, true);
  await permissions.grantPermission(driveId, founder, "READ", host.key);
  return plan;
}

/**
 * Whether the document has a place in a drive. Then somebody may be using it, and
 * nothing may be deleted, whatever else looks wrong.
 */
async function isPlaced(id: string): Promise<boolean> {
  // Nothing comes back for one that was never made, or is deleted.
  const [document] = await switchboard().client.read.getMany([id]);
  return (document as unknown) !== undefined && (await parentsOf(id)).count > 0;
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
  const group = (part: string) => idOf(groupDocumentType, partOf(seed, part));
  for (const id of [
    driveId,
    publicationId,
    await group("authors"),
    await group("editors"),
  ]) {
    await discardDocument(id);
  }
  // It leads to the others, so it goes last.
  await discardFirst(await idOf(groupDocumentType, seed), note);
}

/** Deletes the first group, and forgets that there was a beginning. */
async function discardFirst(id: string, note: string): Promise<void> {
  await discardDocument(id);
  await forget(id, note);
}

async function discardDocument(id: string): Promise<void> {
  const { write } = switchboard().client;
  // Before it is gone, so that nobody looks for it in vain after a crash here.
  await unmark(id);
  try {
    if (!(await write.isDocumentIdTaken(id))) return;
    await (
      await write.deleteDocument(id)
    ).readable;
  } catch (error) {
    // Nobody can use it or see it, so it does no harm.
    logFailure(`Half-made document ${id} couldn't be deleted`, error);
  }
}
