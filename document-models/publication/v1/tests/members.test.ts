import { describe, expect, it } from "vitest";
import { DuplicateMember, LastAdmin, MemberNotFound } from "../errors.js";
import { actions, AT, expectRejected, setUp } from "./helpers.js";

const addBo = actions.addMember({
  id: "bo",
  name: "Bo",
  role: "AUTHOR",
  at: AT,
});

describe("Publication v1 members", () => {
  it("adds, renames, promotes and removes members", () => {
    const state = setUp(
      addBo,
      actions.renameMember({ id: "bo", name: "Bo B." }),
      actions.setMemberRole({ id: "bo", role: "ADMIN" }),
      actions.setMemberRole({ id: "ada", role: "EDITOR" }),
      actions.removeMember({ id: "ada" }),
    ).state.global;
    expect(state.members).toStrictEqual([
      { id: "bo", name: "Bo B.", role: "ADMIN", addedAt: AT },
    ]);
  });

  it("keeps the last admin", () => {
    const document = setUp(addBo);
    expectRejected(document, actions.removeMember({ id: "ada" }), LastAdmin);
    expectRejected(
      document,
      actions.setMemberRole({ id: "ada", role: "EDITOR" }),
      LastAdmin,
    );
  });

  it("lets the last admin stay admin", () => {
    setUp(actions.setMemberRole({ id: "ada", role: "ADMIN" }));
  });

  it("refuses a second member with the same id", () => {
    expectRejected(setUp(addBo), addBo, DuplicateMember);
  });

  it("refuses to change a member that does not exist", () => {
    for (const action of [
      actions.renameMember({ id: "no", name: "No" }),
      actions.setMemberRole({ id: "no", role: "EDITOR" }),
      actions.removeMember({ id: "no" }),
    ]) {
      expectRejected(setUp(), action, MemberNotFound);
    }
  });
});
