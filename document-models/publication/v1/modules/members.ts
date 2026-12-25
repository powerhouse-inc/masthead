/** Who works on the publication, and in which role. */
import { ph } from "document-model";
import { assertLowerCase } from "../../../shared/checks.js";
import { publicationModel, Role } from "../definition.js";
import {
  BlankName,
  DuplicateMember,
  InvalidId,
  LastAdmin,
  MemberNotFound,
  NotSetUp,
} from "../errors.js";
import { checkedName } from "./checks.js";
import { assertSetUp } from "./settings.js";

function findMember<T extends { id: string }>(members: T[], id: string): T {
  const member = members.find((candidate) => candidate.id === id);
  if (member === undefined) {
    throw new MemberNotFound(`No member has id ${id}.`);
  }
  return member;
}

/** Refuses to take the admin role from the only member who has it. */
function assertAnotherAdmin(
  members: { id: string; role: string }[],
  id: string,
) {
  if (!members.some((other) => other.id !== id && other.role === "ADMIN")) {
    throw new LastAdmin("A publication needs an admin.");
  }
}

export const publicationMembers = publicationModel.module("members", {
  operations: ({ global }) => ({
    addMember: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          name: ph.String({ required: true }),
          role: ph.ref(Role, { required: true }),
          at: ph.DateTime({ required: true }),
        },
      }),
      errors: [NotSetUp, InvalidId, DuplicateMember, BlankName],
      reduce(state, input, { errors }) {
        assertSetUp(state);
        assertLowerCase(input.id);
        if (state.members.some((member) => member.id === input.id)) {
          throw new errors.DuplicateMember(`Member ${input.id} exists.`);
        }
        state.members.push({
          id: input.id,
          name: checkedName(input.name),
          role: input.role,
          addedAt: input.at,
        });
        state.formerMembers = state.formerMembers.filter(
          (former) => former.id !== input.id,
        );
      },
    }),

    setMemberRole: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          role: ph.ref(Role, { required: true }),
        },
      }),
      errors: [NotSetUp, MemberNotFound, LastAdmin],
      reduce(state, input) {
        assertSetUp(state);
        const member = findMember(state.members, input.id);
        if (input.role !== "ADMIN") {
          assertAnotherAdmin(state.members, input.id);
        }
        member.role = input.role;
      },
    }),

    renameMember: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          name: ph.String({ required: true }),
        },
      }),
      errors: [NotSetUp, MemberNotFound, BlankName],
      reduce(state, input) {
        assertSetUp(state);
        findMember(state.members, input.id).name = checkedName(input.name);
      },
    }),

    removeMember: global({
      input: ph.input({ fields: { id: ph.OID({ required: true }) } }),
      errors: [NotSetUp, MemberNotFound, LastAdmin],
      reduce(state, input) {
        assertSetUp(state);
        const { id, name } = findMember(state.members, input.id);
        assertAnotherAdmin(state.members, id);
        state.members = state.members.filter((member) => member.id !== id);
        state.formerMembers.push({ id, name });
      },
    }),
  }),
});
