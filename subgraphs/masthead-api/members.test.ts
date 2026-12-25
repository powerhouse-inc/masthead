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
