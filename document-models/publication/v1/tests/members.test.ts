import { describe, expect, it } from "vitest";
import {
  DuplicateMember,
  InvalidId,
  LastAdmin,
  MemberNotFound,
} from "../errors.js";
import {
  actions,
  AT,
  expectRejected,
  setUp,
  setUpInput,
  utils,
} from "./helpers.js";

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

  it("keeps the id and the last name of somebody who was removed", () => {
    const removed = setUp(
      addBo,
      actions.renameMember({ id: "bo", name: "Bo B." }),
      actions.removeMember({ id: "bo" }),
    ).state.global;
    expect(removed.members.map(({ id }) => id)).toStrictEqual(["ada"]);
    expect(removed.formerMembers).toStrictEqual([{ id: "bo", name: "Bo B." }]);
  });

  it("lists nobody as a former member who is back, and nobody twice", () => {
    const addCy = actions.addMember({
      id: "cy",
      name: "Cy",
      role: "EDITOR",
      at: AT,
    });
    const back = [
      addBo,
      addCy,
      actions.removeMember({ id: "bo" }),
      actions.removeMember({ id: "cy" }),
      actions.addMember({ id: "bo", name: "Bo B.", role: "EDITOR", at: AT }),
    ];
    const cy = { id: "cy", name: "Cy" };
    const state = setUp(...back).state.global;
    expect(state.formerMembers).toStrictEqual([cy]);
    expect(state.members.map(({ name }) => name)).toStrictEqual([
      "Ada",
      "Bo B.",
    ]);
    const again = setUp(...back, actions.removeMember({ id: "bo" }));
    expect(again.state.global.formerMembers).toStrictEqual([
      cy,
      { id: "bo", name: "Bo B." },
    ]);
  });

  it("can't rename a former member, or give them a role", () => {
    const document = setUp(addBo, actions.removeMember({ id: "bo" }));
    for (const action of [
      actions.renameMember({ id: "bo", name: "No" }),
      actions.setMemberRole({ id: "bo", role: "ADMIN" }),
      actions.removeMember({ id: "bo" }),
    ]) {
      expectRejected(document, action, MemberNotFound);
    }
  });

  it("takes ids in lower case only, so that nobody is in it twice", () => {
    expectRejected(
      setUp(addBo),
      actions.addMember({ id: "Bo", name: "Bo", role: "EDITOR", at: AT }),
      InvalidId,
    );
    expectRejected(
      utils.createDocument(),
      actions.setUp({ ...setUpInput, owner: { id: "0xAb", name: "Ada" } }),
      InvalidId,
    );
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
