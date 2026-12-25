import { breakNextWrite, createNewsroom, PEOPLE, refusal } from "./testing.js";

const { admin, editor, author, stranger } = PEOPLE;

describe("members", () => {
  const newsroom = async () => {
    const { api, driveId } = await createNewsroom();
    const run = (name: string, args: object, person: string = admin) =>
      api.run(name, { driveId, ...args }, person);
    const ids = () => api.publication(driveId).members.map(({ id }) => id);
    return { api, driveId, run, ids };
  };
  const SAM = { id: stranger, name: "Sam", role: "AUTHOR" };

  it("get read access when added, and lose it when removed", async () => {
    const { api, driveId, run, ids } = await newsroom();
    await run("mastheadAddMember", {
      ...SAM,
      id: ` ${stranger.toUpperCase().replace("0X", "0x")} `,
    });
    expect(ids()).toContain(stranger);
    expect(api.permissions.grant(driveId, stranger)).toBe("READ");
    await run("mastheadRemoveMember", { id: stranger });
    expect(ids()).not.toContain(stranger);
    expect(api.permissions.grant(driveId, stranger)).toBeUndefined();
    await expect(
      run("mastheadJoin", { me: { name: "Sam" } }, stranger),
    ).rejects.toMatchObject(refusal("FORBIDDEN", /open this drive/));
  });

  it.each(["WRITE", "ADMIN"] as const)(
    "keep a %s grant when added and removed",
    async (level) => {
      const { api, driveId, run } = await newsroom();
      await api.permissions.grantPermission(driveId, stranger, level, admin);
      await run("mastheadAddMember", SAM);
      expect(api.permissions.grant(driveId, stranger)).toBe(level);
      await run("mastheadRemoveMember", { id: stranger });
      expect(api.permissions.grant(driveId, stranger)).toBe(level);
    },
  );

  it("aren't added when the drive can't be shared with them", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { api, run } = await newsroom();
    vi.spyOn(api.permissions, "grantPermission").mockRejectedValueOnce(
      new Error("database is gone"),
    );
    const before = api.snapshot();
    await expect(run("mastheadAddMember", SAM)).rejects.toMatchObject(
      refusal("ACCESS_UNCHANGED", /wasn't added/),
    );
    expect(api.snapshot()).toEqual(before);
    error.mockRestore();
  });

  it("aren't removed when their access can't be taken back", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { api, run } = await newsroom();
    vi.spyOn(api.permissions, "revokePermission").mockRejectedValueOnce(
      new Error("database is gone"),
    );
    const before = api.snapshot();
    await expect(
      run("mastheadRemoveMember", { id: author }),
    ).rejects.toMatchObject(refusal("ACCESS_UNCHANGED", /wasn't removed/));
    expect(api.snapshot()).toEqual(before);
    error.mockRestore();
  });

  it("lose the new access again when they can't be added", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { api, run } = await newsroom();
    const before = api.snapshot();
    // The write fails after the grant.
    const grant = api.permissions.grantPermission.bind(api.permissions);
    vi.spyOn(api.permissions, "grantPermission").mockImplementationOnce(
      async (...args) => {
        await grant(...args);
        breakNextWrite(api);
      },
    );
    await expect(run("mastheadAddMember", SAM)).rejects.toMatchObject(
      refusal("INTERNAL_SERVER_ERROR", /^Something went wrong.*Try again/),
    );
    expect(api.snapshot()).toEqual(before);
    error.mockRestore();
  });

  it("are told apart by their wallet address", async () => {
    const { api, run } = await newsroom();
    const before = api.snapshot();
    for (const id of ["sam", "0x123", ""]) {
      await expect(
        run("mastheadAddMember", { ...SAM, id }),
      ).rejects.toMatchObject(refusal("INVALID_ADDRESS", /wallet address/));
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
