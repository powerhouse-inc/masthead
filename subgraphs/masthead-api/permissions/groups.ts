/**
 * Who is in a publication. Three places say so: a READ grant opens the drive, a
 * group is what the reactor goes by, and the publication's list has the names
 * and the roles for people and for the API.
 *
 * Without enforcement there are no groups, and the list alone has the roles.
 *
 * Everything that changes them runs while the publication's lock is held.
 */
import {
  createAction,
  groupDocumentType,
  type ActionOf,
  type PHBaseState,
  type PHDocument,
  type PHGroupState,
} from "document-model";
import { Publication } from "../../../document-models/publication/index.js";
import type { Role } from "../../../lib/roles.js";
import { afterAccepted } from "../accepted.js";
import { logFailure, problem } from "../errors.js";
import { afterChange } from "../room/news.js";
import { datedAfter, rehearse, write } from "../writes.js";
import { existing } from "./by-id.js";
import type { NewDocument, Origin } from "./create.js";
import { driveIsClosed, letIn, limitToReading, readersOf } from "./drive.js";
import {
  driveOf,
  groupsIn,
  isIntact,
  isPublication,
  type DriveId,
  type PublicationDocument,
} from "./find.js";
import { withOwnId } from "./own-id.js";
import {
  GROUP_OF,
  idsOf,
  policyOf,
  type GroupName,
  type Groups,
} from "./policy.js";
import { isEnforcing, switchboard } from "./switchboard.js";

const { actions } = Publication;

/** From the one who may do least. */
const ROLES: Role[] = ["AUTHOR", "EDITOR", "ADMIN"];

// ── the groups ────────────────────────────────────────────────────────────

/** The model of a group belongs to the Switchboard, not to this package. */
const changeGroup = (type: "ADD_MEMBER" | "REMOVE_MEMBER", address: string) =>
  createAction(type, { address }, undefined, undefined, "global");

const NAMES: Record<GroupName, string> = {
  admins: "Admins",
  editors: "Editors",
  authors: "Authors",
};

/** One of the three groups of a drive, with its first members, to be made. */
export const newGroup = (
  group: GroupName,
  driveId: string,
  origin: Origin,
  members: string[] = [],
): NewDocument => ({
  origin,
  type: groupDocumentType,
  policy: policyOf(groupDocumentType, switchboard().host.key),
  // The description says which drive it is for: see `madeFor`.
  global: { name: NAMES[group], description: driveId, members: [] },
  // By an operation, so that the reactor knows since when.
  first: members.map((address) => changeGroup("ADD_MEMBER", address)),
  driveId,
});

const readGroup = (groups: Groups, role: Role) =>
  existing<PHDocument<PHBaseState & { global: PHGroupState }>>(
    groups[GROUP_OF[role]],
  );

/** Who is in the group of a role, in lower case. */
async function inGroup(groups: Groups, role: Role): Promise<string[]> {
  const { state } = await readGroup(groups, role);
  return state.global.members.map((address) => address.toLowerCase());
}

/** Who has a role in the publication, by whatever the reactor goes by. */
export async function peopleIn(
  publication: PublicationDocument,
  role: Role,
): Promise<string[]> {
  if (isEnforcing()) return inGroup(groupsIn(publication), role);
  const { members } = publication.state.global;
  return members.filter((one) => one.role === role).map(({ id }) => id);
}

/**
 * When the last of the groups has changed. What members do has to be dated after
 * it, or the reactor may judge it by the roles they had before.
 */
export async function lastChangeOf(groups: Groups): Promise<string> {
  const all = await Promise.all(idsOf(groups).map((id) => existing(id)));
  const dates = all.map(({ header }) => header.lastModifiedAtUtcIso);
  return dates.sort().at(-1) ?? "";
}

/** Puts the person in the group of the role, and in no other; or in none. */
async function moveTo(
  groups: Groups,
  person: string,
  role: Role | null,
): Promise<void> {
  if (!isEnforcing()) return;
  const change = async (of: Role, type: "ADD_MEMBER" | "REMOVE_MEMBER") => {
    const from = await afterAccepted(groups);
    const group = await readGroup(groups, of);
    const actions = datedAfter(group, [changeGroup(type, person)], from);
    const handle = await withOwnId(() =>
      switchboard().client.write.execute(group.header.id, "main", actions),
    );
    const { job } = await handle.readable;
    if (!job.result?.allApplied) throw new Error(`${type} was refused`);
  };
  // Out before in: nobody has two roles, not even for a moment.
  for (const other of ROLES) {
    if (other !== role && (await inGroup(groups, other)).includes(person)) {
      await change(other, "REMOVE_MEMBER");
    }
  }
  if (role && !(await inGroup(groups, role)).includes(person)) {
    await change(role, "ADD_MEMBER");
  }
}

/** The room reads the groups with the publication, once a change is over. */
const thenHeard = async <T>(
  publicationId: string,
  task: Promise<T>,
): Promise<T> => {
  try {
    return await task;
  } finally {
    afterChange(publicationId);
  }
};

// ── changing who is in ────────────────────────────────────────────────────

export interface MemberChange {
  person: string;
  /** Null for somebody who leaves. */
  role: Role | null;
  /** What the publication records. */
  record: ActionOf<typeof Publication>;
  by: string;
}

/**
 * Changes someone's access and what the publication says about them. Access goes
 * first when they leave, and the publication's list always comes last. If it
 * breaks off, what is half done is taken back, and it can be done again.
 */
export const changeMember = (
  driveId: DriveId,
  publication: PublicationDocument,
  change: MemberChange,
): Promise<void> =>
  thenHeard(publication.header.id, changeIt(driveId, publication, change));

async function changeIt(
  driveId: DriveId,
  publication: PublicationDocument,
  { person, role, record, by }: MemberChange,
): Promise<void> {
  // Its refusal, such as that of the last admin, must come before anything.
  rehearse(Publication, publication, [record]);
  const { client, permissions } = switchboard();
  try {
    if (role === null) await permissions.revokePermission(driveId, person);
    // Replaces a right to write, which nobody but the Switchboard should have.
    else await letIn(driveId, person, by);
    await moveTo(groupsIn(publication), person, role);
    await write({ clients: client }, Publication, publication, [record]);
  } catch (error) {
    logFailure("A change of a publication's members broke off", error);
    await reconcileMembers(publication.header.id).catch((again: unknown) =>
      logFailure("It couldn't be cleaned up yet", again),
    );
    throw problem(
      "INCOMPLETE",
      "Not everything worked. Reload the page, check the list of members, and try again.",
    );
  }
}

/**
 * Repairs a change of members that broke off, so that the three places agree,
 * and takes away every right to change the drive. It never gives anything, only
 * takes away what the three don't all give: an admin repeats the change, and it
 * is as it should be.
 */
export const reconcileMembers = (publicationId: string): Promise<void> =>
  thenHeard(publicationId, reconcile(publicationId));

async function reconcile(publicationId: string): Promise<void> {
  const { client } = switchboard();
  const publication = await existing(publicationId);
  if (!isPublication(publication)) return;
  const driveId = driveOf(publication);
  // The grants on an open drive say nothing about who should have access.
  if (!(await driveIsClosed(driveId)) || !(await isIntact(publication))) return;

  const groups = groupsIn(publication);
  const { members } = publication.state.global;
  const isListed = (id: string) => members.some((member) => member.id === id);
  await limitToReading(driveId, isListed);
  const grants = await readersOf(driveId);
  const inGroups = {
    AUTHOR: await peopleIn(publication, "AUTHOR"),
    EDITOR: await peopleIn(publication, "EDITOR"),
    ADMIN: await peopleIn(publication, "ADMIN"),
  };
  const admins = members.filter(
    ({ id, role }) =>
      role === "ADMIN" && grants.has(id) && inGroups.ADMIN.includes(id),
  );
  const people = new Set([
    ...members.map(({ id }) => id),
    ...ROLES.flatMap((role) => inGroups[role]),
  ]);

  const changes: ActionOf<typeof Publication>[] = [];
  for (const id of people) {
    const listed = members.find((member) => member.id === id)?.role ?? null;
    const held = ROLES.filter((role) => inGroups[role].includes(id));
    const mayStay = listed !== null && grants.has(id);
    // The most that the list and a group both give, if they give anything.
    const role =
      (mayStay &&
        held.findLast((one) => ROLES.indexOf(one) <= ROLES.indexOf(listed))) ||
      null;
    if (mayStay && role === listed && held.length === 1) continue;
    if (listed === "ADMIN" && !admins.some((admin) => admin.id !== id)) {
      logFailure(
        `Publication ${publicationId}`,
        "its only admin has no access to the drive any more",
      );
      continue;
    }
    await moveTo(groups, id, role);
    if (listed && !mayStay) changes.push(actions.removeMember({ id }));
    // Without a group they can do nothing until an admin sets their role again.
    else if (listed && (role ?? "AUTHOR") !== listed) {
      changes.push(actions.setMemberRole({ id, role: role ?? "AUTHOR" }));
    }
  }
  if (changes.length > 0) {
    await write({ clients: client }, Publication, publication, changes);
  }
}
