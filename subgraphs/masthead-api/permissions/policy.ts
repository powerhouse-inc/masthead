/**
 * The policies of Masthead's documents. The reactor itself enforces them, on
 * every write and read, wherever it comes from.
 *
 * The last grant that applies wins and nothing is allowed by default, so there
 * are only allows. A policy can be read by everyone who reaches the document,
 * so it names groups and never a person.
 *
 * Documents keep the policy they were made with. After a change here, the ones
 * that exist need the new grants, or `isOurs` no longer knows them.
 */
import { canonicalJson, type Condition, type Grant } from "document-model";
import type { Role } from "../../../lib/roles.js";

/** The ids of a publication's three groups. */
export type Groups = Record<GroupName, string>;
export type GroupName = "admins" | "editors" | "authors";

export const GROUP_OF = {
  ADMIN: "admins",
  EDITOR: "editors",
  AUTHOR: "authors",
} as const satisfies Record<Role, GroupName>;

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

/** The groups that a publication's or a post's policy names. */
export function groupsOf(grants: Grant[]): Groups | undefined {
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
