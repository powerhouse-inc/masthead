import { createAction, groupDocumentType } from "document-model";
import { Publication } from "../../document-models/publication/index.js";
import { createNewsroom, PEOPLE, refusal } from "./testing.js";

const { admin, editor, author, reader, stranger } = PEOPLE;

describe("members", () => {
  const newsroom = async () => {
    const { api, driveId } = await createNewsroom();
    // Each change takes it away anyway: only members have access.
    await api.permissions.revokePermission(driveId, reader);
    const run = (name: string, args: object, person: string = admin) =>
      api.run(name, { driveId, ...args }, person);
    const ids = () => api.publication(driveId).members.map(({ id }) => id);
    return { api, driveId, run, ids };
  };
  const SAM = { id: stranger, name: "Sam", role: "AUTHOR" };

  it("give up a right to write when they are added", async () => {
    const { api, driveId, run } = await newsroom();
    await api.permissions.grantPermission(driveId, stranger, "WRITE", admin);
    await run("mastheadAddMember", SAM);
    expect(api.permissions.grant(driveId, stranger)).toBe("READ");
  });

  it("give it up when their role changes, too", async () => {
    const { api, driveId, run } = await newsroom();
    for (const level of ["WRITE", "ADMIN"] as const) {
      await api.permissions.grantPermission(driveId, author, level, admin);
      await run("mastheadSetMemberRole", { id: author, role: "EDITOR" });
      expect(api.permissions.grant(driveId, author)).toBe("READ");
      await run("mastheadSetMemberRole", { id: author, role: "AUTHOR" });
    }
  });

  it("can't be changed by an admin whom the repair before it demotes", async () => {
    const { api, driveId, run, ids } = await newsroom();
    await run("mastheadSetMemberRole", { id: editor, role: "ADMIN" });
    // Something to repair, and at that moment somebody else changes Ada's role.
    await api.permissions.revokePermission(driveId, author);
    const groups = api.documents(groupDocumentType, driveId);
    const move = (name: string, type: string) => {
      const group = groups.find(
        ({ state }) =>
          (state as { global?: { name?: string } }).global?.name === name,
      );
      const { id = "" } = group?.header ?? {};
      const address = { address: admin };
      return api.write(
        id,
        createAction(type, address, undefined, undefined, "global"),
      );
    };
    const [{ header }] = api.documents("masthead/publication", driveId);
    api.beforeNextWrite(async () => {
      await move("Admins", "REMOVE_MEMBER");
      await move("Authors", "ADD_MEMBER");
      await api.write(
        header.id,
        Publication.actions.setMemberRole({ id: admin, role: "AUTHOR" }),
      );
    });
    await expect(run("mastheadAddMember", SAM)).rejects.toMatchObject(
      refusal("FORBIDDEN", /Only an admin/),
    );
    expect(ids()).toEqual([admin, editor]);
  });

  it("keep no right at all when they are removed", async () => {
    const { api, driveId, run } = await newsroom();
    await api.permissions.grantPermission(driveId, author, "ADMIN", admin);
    await run("mastheadRemoveMember", { id: author });
    expect(api.permissions.grant(driveId, author)).toBeUndefined();
  });

  it("are remembered by name when they are removed", async () => {
    const { api, driveId, run, ids } = await newsroom();
    await run("mastheadRemoveMember", { id: author });
    expect(ids()).toEqual([admin, editor]);
    expect(api.publication(driveId).formerMembers).toEqual([
      { id: author, name: "Bo" },
    ]);
  });

  it("are told apart by their wallet address", async () => {
    const { api, run } = await newsroom();
    const before = api.snapshot();
    for (const id of ["sam", "0x123", "", `${stranger}0`]) {
      for (const name of [
        "mastheadAddMember",
        "mastheadSetMemberRole",
        "mastheadRenameMember",
        "mastheadRemoveMember",
      ]) {
        const { role } = SAM;
        const args = Object.fromEntries(
          Object.entries({ id, name: "Sam", role }).filter(([key]) =>
            api.argumentsOf(name).includes(key),
          ),
        );
        await expect(run(name, args)).rejects.toMatchObject(
          refusal("INVALID_ADDRESS", /wallet address/),
        );
      }
    }
    await expect(
      run("mastheadAddMember", { ...SAM, id: author }),
    ).rejects.toMatchObject(refusal("DUPLICATE_MEMBER", /already a member/));
    expect(api.snapshot()).toEqual(before);
  });

  it("may change their own name, and only that", async () => {
    const { api, driveId, run } = await newsroom();
    await run("mastheadRenameMember", { id: author, name: "Bob" }, author);
    expect(api.publication(driveId).members).toMatchObject([
      { name: "Ada" },
      { name: "Eli" },
      { name: "Bob", role: "AUTHOR" },
    ]);
  });

  it("can't have a name that slows down or breaks the publication", async () => {
    const { api, run } = await newsroom();
    const before = api.snapshot();
    for (const [name, code] of [
      ["x".repeat(101), "TOO_MUCH"],
      ["Bo\0b", "INVALID"],
    ]) {
      for (const [mutation, args, person] of [
        ["mastheadRenameMember", { id: author }, author],
        ["mastheadAddMember", SAM, admin],
      ] as const) {
        await expect(
          run(mutation, { ...args, name }, person),
        ).rejects.toMatchObject(refusal(code, /\.$/));
      }
    }
    expect(api.snapshot()).toEqual(before);
  });

  it("always include an admin", async () => {
    const { api, run } = await newsroom();
    const before = api.snapshot();
    const lastAdmin = {
      extensions: { code: "LAST_ADMIN", errorName: "LastAdmin" },
      message: expect.stringMatching(/Make someone else an admin/) as string,
    };
    await expect(
      run("mastheadRemoveMember", { id: admin }),
    ).rejects.toMatchObject(lastAdmin);
    await expect(
      run("mastheadSetMemberRole", { id: admin, role: "EDITOR" }),
    ).rejects.toMatchObject(lastAdmin);
    expect(api.snapshot()).toEqual(before);
  });

  it("lose their say at once when an admin demotes them", async () => {
    const { run } = await newsroom();
    await run("mastheadSetMemberRole", { id: editor, role: "ADMIN" });
    const [demoted, late] = await Promise.allSettled([
      run("mastheadSetMemberRole", { id: editor, role: "AUTHOR" }),
      run("mastheadUpdateSettings", { name: "Mine" }, editor),
    ]);
    expect(demoted.status).toBe("fulfilled");
    expect(late.status).toBe("rejected");
  });
});
