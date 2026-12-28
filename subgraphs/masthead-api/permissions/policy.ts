/**
 * The policies of Masthead's documents. The reactor itself enforces them, on
 * every write and read, wherever it comes from.
 *
 * The last grant that applies wins and nothing is allowed by default, so there
 * are only allows. A policy can be read by everyone who reaches the document,
 * so it names groups and never a person.
 *
 * Documents keep the policy they were made with until the next start, and their
 * history keeps it for good. So a policy never changes: see `POLICIES`.
 */
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import {
  canonicalJson,
  groupDocumentType,
  moveGrant,
  removeGrant,
  setGrant,
  type Action,
  type Condition,
  type Grant,
} from "document-model";
import { Post } from "../../../document-models/post/index.js";
import { Publication } from "../../../document-models/publication/index.js";
import type { Role } from "../../../lib/roles.js";
import { isEnforcing } from "./switchboard.js";

/** The ids of a publication's three groups. */
export type Groups = Record<GroupName, string>;
export type GroupName = "admins" | "editors" | "authors";

export const GROUP_OF = {
  ADMIN: "admins",
  EDITOR: "editors",
  AUTHOR: "authors",
} as const satisfies Record<Role, GroupName>;

/** Of a publication without policies, which has none: its list says it all. */
export const NO_GROUPS: Groups = { admins: "", editors: "", authors: "" };

/** The ids of those that there are. */
export const idsOf = (groups: Groups): string[] =>
  Object.values(groups).filter(Boolean);

export interface Policy {
  version: 1;
  grants: Grant[];
}

// ── the operations of a post, each in exactly one list ────────────────────

/** What authors do to their own posts, and editors to all. */
export const WRITE_POST = [
  "EDIT_CONTENT",
  "EDIT_BRIEF",
  "ADD_MEDIA",
  "UPDATE_MEDIA",
  "REMOVE_MEDIA",
  "SET_COVER",
  "SET_DESTINATIONS",
  "EDIT_DESTINATION",
  "REMOVE_DESTINATION",
  "SUBMIT",
  "WITHDRAW",
];

/** What every member does on any post. The reducer knows whose comment it is. */
export const DISCUSS = ["ADD_COMMENT", "REMOVE_OWN_COMMENT"];

/** What only editors and admins do, on any post. */
export const EDIT_POSTS = [
  "REVIEW",
  "REVIEW_DESTINATION",
  "REOPEN_DESTINATION",
  "REMOVE_COMMENT",
  "ARCHIVE",
  "RESTORE",
];

/**
 * What needs the Switchboard's overview, and nothing that a person does: the
 * Switchboard also signs whatever reaches it unsigned.
 */
export const SERVER_ONLY = [
  "SET_UP",
  "RETURN_TO_REVIEW",
  "SCHEDULE",
  "UNSCHEDULE",
  "MARK_MISSED",
  "START_PUBLISHING",
  "RECORD_DELIVERY",
  "TAKE_OFF_BLOG",
];

/** What the policy of a post says of people, for the door to say it, too. */
export const mayDo = (role: Role, type: string, isTheirPost: boolean) =>
  DISCUSS.includes(type) ||
  (WRITE_POST.includes(type) && (isTheirPost || role !== "AUTHOR")) ||
  (EDIT_POSTS.includes(type) && role !== "AUTHOR");

// ── the operations of the other documents, all the Switchboard's ──────────

export const PUBLICATION_OPERATIONS = [
  "SET_UP",
  "UPDATE_SETTINGS",
  "SET_REVIEW_RULES",
  "SET_AI_SETTINGS",
  "ADD_MEMBER",
  "SET_MEMBER_ROLE",
  "RENAME_MEMBER",
  "REMOVE_MEMBER",
  "SAVE_SLOT",
  "REMOVE_SLOT",
  "SAVE_PRESET",
  "REMOVE_PRESET",
  "SAVE_CHANNEL",
  "SET_CHANNEL_CONNECTION",
  "SET_CHANNEL_ENABLED",
  "REMOVE_CHANNEL",
];

export const GROUP_OPERATIONS = [
  "SET_GROUP_NAME",
  "ADD_MEMBER",
  "REMOVE_MEMBER",
];

/**
 * What Powerhouse's base reducer does to any document, besides its policy and
 * its place. No policy allows it. Where none counts, the tables have to refuse
 * it: `RETRACT` takes back any action, whoever did it.
 */
export const BASE_OPERATIONS = [
  "RETRACT",
  "UNDO",
  "REDO",
  "NOOP",
  "SET_NAME",
  "SET_PREFERRED_EDITOR",
  "SET_SLUG",
];

/**
 * What there is to do to a drive. Its listeners, triggers and sharing belong to
 * each Connect, and nobody changes them on the Switchboard.
 */
export const DRIVE_OPERATIONS = [
  "ADD_FILE",
  "ADD_FOLDER",
  "DELETE_NODE",
  "UPDATE_FILE",
  "UPDATE_NODE",
  "COPY_NODE",
  "MOVE_NODE",
  "SET_DRIVE_NAME",
  "SET_DRIVE_ICON",
];

// ── the policies ──────────────────────────────────────────────────────────

const me = { attr: "subject.address" };
const key = { attr: "subject.key" };

/**
 * The person whom the action names has signed it with a key of their own. The
 * Switchboard is signed in with somebody's wallet, who may well be a member:
 * what it signs still isn't theirs.
 */
const signedByMe = (server: string): Condition[] => [
  { eq: [{ attr: "action.input.by.id" }, me] },
  { ne: [key, { lit: server }] },
];
const MY_POST: Condition = { eq: [{ attr: "doc.global.author.id" }, me] };

const allow = (
  id: string,
  principal: Grant["principal"],
  capability: Grant["capability"],
  where?: Condition[],
): Grant => ({
  id,
  description: id,
  effect: "allow",
  principal,
  capability,
  ...(where && { where: { and: where } }),
});

const execute = (operation: string[]): Grant["capability"] => ({
  can: "execute",
  scope: "global",
  operation,
});

/** The Switchboard. It goes by its key, since its address can be anyone's. */
function server(serverKey: string, operations: string[]): Grant[] {
  const principal: Grant["principal"] = {
    match: { eq: [key, { lit: serverKey }] },
  };
  return [
    allow("server", principal, execute(operations)),
    allow("server-document", principal, { can: "execute", scope: "document" }),
  ];
}

const readers = (
  { admins, editors, authors }: Groups,
  what: Grant["capability"] = { can: "read", scope: "global" },
): Grant[] =>
  Object.entries({ admins, editors, authors }).map(([name, group]) =>
    allow(`${name}-read`, { group }, what),
  );

/** Settings, members, slots, presets and channels: members read them. */
export const publicationPolicy = (
  serverKey: string,
  groups: Groups,
): Policy => ({
  version: 1,
  grants: [...server(serverKey, PUBLICATION_OPERATIONS), ...readers(groups)],
});

export const postPolicy = (serverKey: string, groups: Groups): Policy => {
  const mine = signedByMe(serverKey);
  const all = [...DISCUSS, ...WRITE_POST, ...EDIT_POSTS];
  return {
    version: 1,
    grants: [
      ...server(serverKey, SERVER_ONLY),
      ...readers(groups),
      allow(
        "authors-discuss",
        { group: groups.authors },
        execute(DISCUSS),
        mine,
      ),
      allow(
        "authors-write-own",
        { group: groups.authors },
        execute(WRITE_POST),
        [...mine, MY_POST],
      ),
      allow("editors-write", { group: groups.editors }, execute(all), mine),
      allow("admins-write", { group: groups.admins }, execute(all), mine),
    ],
  };
};

/**
 * Only the Switchboard. Members see who is in a group anyway, because the
 * policies of the documents they read name it.
 */
export const groupPolicy = (serverKey: string): Policy => ({
  version: 1,
  grants: server(serverKey, GROUP_OPERATIONS),
});

/**
 * The Switchboard changes a drive, members read it. The API's own drive has no
 * members.
 */
export const drivePolicy = (serverKey: string, groups?: Groups): Policy => ({
  version: 1,
  grants: [
    ...server(serverKey, DRIVE_OPERATIONS),
    // All of it: Connect can't show a drive without its local part.
    ...(groups ? readers(groups, { can: "read" }) : []),
  ],
});

// ── every policy that counts ──────────────────────────────────────────────

export type PolicyFor = (serverKey: string, groups: Groups) => Policy;

/**
 * The policies of each kind of document, today's first. All of them count as
 * ours. To change one, also by adding an operation to its lists above:
 *
 * 1. Keep the function as it was, with its lists, under another name.
 * 2. Put the new one first, and leave the earlier ones behind it for good:
 *    without them, no post from before could be published any more.
 *
 * The next start gives the documents that exist today's policy. Until it gets to
 * a document, the earlier one still says who may do what there.
 *
 * What an earlier policy has allowed counts for good, also if today's wouldn't:
 * an approval stays one. So if a policy was a mistake, a new one isn't enough. It
 * ends the mistake for whatever comes afterwards. Whether what was done by then
 * may still go out, `checkHistory` has to decide: let it refuse the actions that
 * nobody should have been allowed, by their type, their signer and the rights of
 * that time, or have those posts reviewed again. Leaving the policy out of this
 * list would stop every post that ever had it.
 */
export const POLICIES: Record<string, PolicyFor[]> = {
  [driveDocumentType]: [drivePolicy],
  [groupDocumentType]: [groupPolicy],
  [Publication.documentModel.global.id]: [publicationPolicy],
  [Post.documentModel.global.id]: [postPolicy],
};

/** Whether anything may still have a policy that isn't today's. */
export const hasEarlierPolicies = (): boolean =>
  Object.values(POLICIES).some((policies) => policies.length > 1);

/** The groups, and the API's own drive, name no groups. */
const WITHOUT_GROUPS = new Set<string>([driveDocumentType, groupDocumentType]);

/** All that count for a document of this type and these groups, today's first. */
export function policiesOf(
  type: string,
  serverKey: string,
  groups?: Groups,
): Policy[] {
  if (!(type in POLICIES) || !(groups ?? WITHOUT_GROUPS.has(type))) return [];
  return POLICIES[type].map((policy) => policy(serverKey, groups as Groups));
}

/** The one that a new document of this type gets. */
export function policyOf(
  type: string,
  serverKey: string,
  groups?: Groups,
): Policy {
  const today = policiesOf(type, serverKey, groups).at(0);
  if (today) return today;
  throw new Error(`There is no policy for ${type}`);
}

/**
 * The actions that turn one policy into another. On the way, a document never
 * allows more than the two do. The history of posts is compared with this, so
 * for policies that are in the list already its result must stay the same.
 */
export function grantsFrom(from: Policy, to: Policy): Action[] {
  const actions: Action[] = [];
  const stays = ({ id }: Grant) => to.grants.some((grant) => grant.id === id);
  const now = from.grants.filter(stays);
  for (const grant of from.grants) {
    if (!stays(grant)) actions.push(removeGrant({ id: grant.id }));
  }
  for (const [index, grant] of to.grants.entries()) {
    const at = now.findIndex(({ id }) => id === grant.id);
    const known = at < 0 ? [] : now.splice(at, 1);
    if (!sameGrants(known, [grant])) actions.push(setGrant({ grant }));
    // A new one comes last.
    if ((at < 0 ? now.length : at) !== index) {
      actions.push(moveGrant({ id: grant.id, index }));
    }
    now.splice(index, 0, grant);
  }
  return actions;
}

// ── reading a policy back ─────────────────────────────────────────────────

/** Whether both say the same. The store doesn't keep the order of keys. */
export const sameGrants = (one: Grant[], other: Grant[]) =>
  canonicalJson(one) === canonicalJson(other);

/** Every operation of the document itself that only the Switchboard may run. */
export function serverOperations({ grants }: Policy): string[] {
  const capability = grants.find(({ id }) => id === "server")?.capability;
  const operations =
    capability?.can === "execute" ? capability.operation : undefined;
  if (!Array.isArray(operations)) {
    throw new Error("A policy doesn't say what the Switchboard may do");
  }
  return operations;
}

/** Every operation that a policy allows anybody. */
export const allOperations = ({ grants }: Policy): string[] => [
  ...new Set(
    grants.flatMap(({ capability }) =>
      capability.can === "execute" ? (capability.operation ?? []) : [],
    ),
  ),
];

/** The groups that a publication's or a post's policy names. */
export function groupsOf(grants: Grant[]): Groups | undefined {
  if (!isEnforcing()) return NO_GROUPS;
  const named = (name: GroupName) => {
    const grant = grants.find(({ id }) => id === `${name}-read`);
    return grant && "group" in grant.principal
      ? grant.principal.group
      : undefined;
  };
  const [admins, editors, authors] = [
    named("admins"),
    named("editors"),
    named("authors"),
  ];
  return admins && editors && authors
    ? { admins, editors, authors }
    : undefined;
}
