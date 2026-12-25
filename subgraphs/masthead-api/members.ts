/** Who works on a publication: adding, renaming and removing people, and roles. */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { Publication } from "../../document-models/publication/index.js";
import {
  checksIdentity,
  isAddress,
  permissionsOf,
  personId,
  requireRole,
  withMember,
  type DriveId,
} from "./access.js";
import { logFailure, problem } from "./errors.js";
import { MastheadRole } from "./schema.js";
import { actions, asMember, CALL, change, DONE, now } from "./shared.js";
import { rehearse, write } from "./writes.js";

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

export const memberEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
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
];
