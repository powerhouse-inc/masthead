/** Who works on a publication: adding, renaming and removing people, and roles. */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { Publication } from "../../document-models/publication/index.js";
import { LIMITS } from "../../lib/limits.js";
import {
  asAddress,
  requireMember,
  requireRole,
  withMember,
  type Member,
} from "./access.js";
import { requireStorable, tooMuch } from "./door-checks.js";
import { problem } from "./errors.js";
import {
  changeMember,
  reconcileMembers,
  type MemberChange,
} from "./permissions/groups.js";
import { MastheadRole } from "./schema.js";
import { actions, asMember, CALL, DONE, now, type Call } from "./shared.js";
import { write } from "./writes.js";

/** The address of someone whom an admin names, as it is stored everywhere. */
function checkedAddress(typed: string): string {
  const address = asAddress(typed);
  if (address) return address;
  throw problem(
    "INVALID_ADDRESS",
    "Enter the person's wallet address: 0x, then 40 digits and letters from a to f.",
  );
}

/** Everybody reads the publication, and every member may change their name. */
function checkedName(name: string): string {
  if (name.length > LIMITS.name) throw tooMuch("name");
  requireStorable(name);
  return name;
}

/** Changes who is in, for an admin, after repairing what broke off before. */
const changeMembers = (
  call: Call,
  build: (member: Member) => Omit<MemberChange, "by">,
): Promise<boolean> =>
  asMember(call, "manageMembers", async ({ publication }) => {
    const { args, request, subgraph } = call;
    await reconcileMembers(publication.header.id);
    const member = await requireMember(subgraph, request, args.driveId);
    // The repair may just have taken it away.
    requireRole(member, "manageMembers");
    await changeMember(member.drive.id, member.publication, {
      ...build(member),
      by: member.actor.id,
    });
    return true;
  });

export const memberEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.mutation("mastheadAddMember", {
    description: "Adds someone, and lets them read the drive.",
    args: {
      ...CALL,
      id: ph.OID({ required: true, description: "Their wallet address." }),
      name: ph.String({ required: true }),
      role: ph.ref(MastheadRole, { required: true }),
    },
    type: DONE,
    resolve: (call) =>
      changeMembers(call, () => {
        const { role } = call.args;
        const name = checkedName(call.args.name);
        const person = checkedAddress(call.args.id);
        const record = actions.addMember({ id: person, name, role, at: now() });
        return { person, role, record };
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
      changeMembers(call, () => {
        const { role } = call.args;
        const person = checkedAddress(call.args.id);
        const record = actions.setMemberRole({ id: person, role });
        return { person, role, record };
      }),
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
      withMember(subgraph, request, args.driveId, async (member) => {
        const id = checkedAddress(args.id);
        if (id !== member.actor.id) requireRole(member, "manageMembers");
        await write(request, Publication, member.publication, [
          actions.renameMember({ id, name: checkedName(args.name) }),
        ]);
        return true;
      }),
  }),

  schema.mutation("mastheadRemoveMember", {
    description:
      "Removes someone, and takes back their access to the drive. What their own Connect has copied stays there.",
    args: { ...CALL, id: ph.OID({ required: true }) },
    type: DONE,
    resolve: (call) =>
      changeMembers(call, () => {
        const person = checkedAddress(call.args.id);
        const record = actions.removeMember({ id: person });
        return { person, role: null, record };
      }),
  }),
];
