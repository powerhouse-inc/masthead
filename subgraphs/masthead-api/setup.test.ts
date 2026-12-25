import { Publication } from "../../document-models/publication/index.js";
import {
  createNewsroom,
  createTestApi,
  PEOPLE,
  refusal,
  SET_UP,
} from "./testing.js";

const { admin, editor, reader, stranger } = PEOPLE;

type SetUpResult = {
  publicationId: string;
  openToEveryone: boolean;
  reason: string | null;
};

describe("mastheadSetUp", () => {
  const start = (
    drive: Parameters<ReturnType<typeof createTestApi>["addDrive"]>[0] = {},
  ) => {
    const api = createTestApi();
    const driveId = api.addDrive(drive);
    const setUp = (person: string, args: object = {}) =>
      api.run<SetUpResult>(
        "mastheadSetUp",
        { driveId, ...SET_UP, ...args },
        person,
      );
    return { api, driveId, setUp };
  };

  it("makes the caller the admin and brings the blog", async () => {
    const { api, driveId, setUp } = start({ owner: admin });
    await setUp(admin, { language: "de-de", name: " The Daily " });
    expect(api.publication(driveId)).toMatchObject({
      name: "The Daily",
      slug: "the-daily",
      language: "de-DE",
      timezone: "Europe/Berlin",
      members: [{ id: admin, name: "Ada", role: "ADMIN" }],
      channels: [{ id: "blog", connectionState: "CONNECTED" }],
    });
  });

  it("gives one publication to two people at once", async () => {
    const { api, driveId, setUp } = start({ owner: admin });
    await api.permissions.grantPermission(driveId, editor, "WRITE", admin);
    const [one, two] = await Promise.all([setUp(admin), setUp(editor)]);
    expect(one.publicationId).toBe(two.publicationId);
    expect(api.publication(driveId).members).toHaveLength(1);
  });

  it("needs write on the drive", async () => {
    const { api, driveId, setUp } = start({ owner: admin });
    await api.permissions.grantPermission(driveId, reader, "READ", admin);
    const before = api.snapshot();
    await expect(setUp(reader)).rejects.toMatchObject(
      refusal("FORBIDDEN", /change this drive/),
    );
    await expect(setUp(stranger)).rejects.toMatchObject(
      refusal("FORBIDDEN", /open this drive/),
    );
    expect(api.snapshot()).toEqual(before);
  });

  it("doesn't tell a drive that isn't there from one that is closed", async () => {
    const { api, setUp } = start({ owner: admin });
    const closed = await setUp(stranger).catch(String);
    const missing = await api
      .run("mastheadSetUp", { ...SET_UP, driveId: "nope" }, stranger)
      .catch(String);
    expect(missing).toBe(closed);
  });

  it("works on a drive only", async () => {
    const { api, driveId, setUp } = start({ owner: admin });
    const { publicationId } = await setUp(admin);
    const before = api.snapshot();
    await expect(
      api.run("mastheadSetUp", { ...SET_UP, driveId: publicationId }, admin),
    ).rejects.toMatchObject(refusal("NOT_A_DRIVE", /drive/));
    expect(api.snapshot()).toEqual(before);
    expect(driveId).not.toBe(publicationId);
  });

  it.each([
    [{ timezone: "Europe/Atlantis" }, "UNKNOWN_TIMEZONE", /time zone/],
    [{ timezone: "+02:00" }, "UNKNOWN_TIMEZONE", /time zone/],
    [{ timezone: "" }, "UNKNOWN_TIMEZONE", /time zone/],
    [{ language: "not a language" }, "UNKNOWN_LANGUAGE", /language/],
    [{ language: "" }, "UNKNOWN_LANGUAGE", /language/],
    [{ name: "  " }, "BLANK_NAME", /name/],
    [{ me: { name: " " } }, "BLANK_NAME", /your name/i],
    [{ me: undefined }, "BLANK_NAME", /your name/i],
  ])("refuses %o and changes nothing", async (args, code, message) => {
    const { api, setUp } = start({ protected: false });
    const before = api.snapshot();
    await expect(setUp(admin, args)).rejects.toMatchObject(
      refusal(code, message),
    );
    expect(api.snapshot()).toEqual(before);
  });

  describe("the slug", () => {
    it("gets a number when it is taken, on any drive", async () => {
      const api = createTestApi();
      const slugs: (string | null | undefined)[] = [];
      // More than one page of publications.
      for (let n = 0; n < 4; n++) {
        const driveId = api.addDrive({ owner: admin });
        await api.run("mastheadSetUp", { driveId, ...SET_UP }, admin);
        slugs.push(api.publication(driveId).slug);
      }
      expect(slugs).toEqual([
        "the-daily",
        "the-daily-2",
        "the-daily-3",
        "the-daily-4",
      ]);
    });

    it("stays unique when two drives are set up at once", async () => {
      const api = createTestApi();
      const drives = [admin, editor].map((owner) => api.addDrive({ owner }));
      await Promise.all(
        [admin, editor].map((person, n) =>
          api.run("mastheadSetUp", { driveId: drives[n], ...SET_UP }, person),
        ),
      );
      const slugs = drives.map((id) => api.publication(id).slug);
      expect(new Set(slugs)).toEqual(new Set(["the-daily", "the-daily-2"]));
    });

    it.each([
      ["Straßen & Plätze", "strassen-platze"],
      ["Écho №1!", "echo-no1"],
      ["日本語", "publication"],
      [`${"a".repeat(59)} b`, "a".repeat(59)],
    ])("of %s is %s", async (name, slug) => {
      const { api, driveId, setUp } = start({ owner: admin });
      await setUp(admin, { name });
      expect(api.publication(driveId).slug).toBe(slug);
    });

    it("stays within its length with a number", async () => {
      const api = createTestApi();
      const name = "a".repeat(80);
      const drives = [1, 2].map(() => api.addDrive({ owner: admin }));
      for (const driveId of drives) {
        await api.run("mastheadSetUp", { driveId, ...SET_UP, name }, admin);
      }
      expect(api.publication(drives[1]).slug).toBe(`${"a".repeat(58)}-2`);
    });
  });

  describe("privacy", () => {
    it("protects an open drive and lets its admin in", async () => {
      const { api, driveId, setUp } = start({ protected: false });
      await expect(setUp(admin)).resolves.toMatchObject({
        openToEveryone: false,
        reason: null,
      });
      expect(api.permissions.protected.has(driveId)).toBe(true);
      expect(api.permissions.grant(driveId, admin)).toBe("ADMIN");
      await expect(setUp(stranger)).rejects.toMatchObject(
        refusal("FORBIDDEN", /open this drive/),
      );
    });

    it("closes the drive before the publication is in it", async () => {
      const { api, driveId, setUp } = start({ protected: false });
      const protect = vi.spyOn(api.permissions, "setDocumentProtection");
      protect.mockImplementationOnce((id) => {
        expect(api.documents("masthead/publication")).toEqual([]);
        expect(api.permissions.grant(id, admin)).toBe("ADMIN");
        api.permissions.protected.add(id);
        return Promise.resolve();
      });
      await setUp(admin);
      expect(protect).toHaveBeenCalledExactlyOnceWith(driveId, true);
    });

    it("leaves a protected drive as it is", async () => {
      const { api, driveId, setUp } = start({ protected: true });
      await api.permissions.grantPermission(driveId, editor, "WRITE", admin);
      await expect(setUp(editor)).resolves.toMatchObject({
        openToEveryone: false,
      });
      expect(api.permissions.grant(driveId, editor)).toBe("WRITE");
    });

    it("leaves the drive open when asked to, and says so", async () => {
      const { api, driveId, setUp } = start({ protected: false });
      await expect(setUp(admin, { private: false })).resolves.toMatchObject({
        openToEveryone: true,
        reason: expect.stringMatching(/everyone/) as string,
      });
      expect(api.permissions.protected.has(driveId)).toBe(false);
      expect(api.permissions.grant(driveId, admin)).toBeUndefined();
    });

    it.each(["grantPermission", "setDocumentProtection"] as const)(
      "says that the drive is open when %s fails",
      async (method) => {
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        const { api, driveId, setUp } = start({ protected: false });
        vi.spyOn(api.permissions, method).mockRejectedValueOnce(
          new Error("database is gone"),
        );
        const result = await setUp(admin);
        expect(result.openToEveryone).toBe(true);
        expect(result.reason).toMatch(/couldn't be protected/);
        expect(result.reason).not.toMatch(/database/);
        expect(api.publication(driveId).name).toBe("The Daily");
        expect(error).toHaveBeenCalledOnce();
        error.mockRestore();
      },
    );

    it("lets nobody take over someone else's open drive", async () => {
      const { api, driveId, setUp } = start({ owner: admin, protected: false });
      await expect(setUp(stranger)).resolves.toMatchObject({
        openToEveryone: true,
        reason: expect.stringMatching(/owner/) as string,
      });
      expect(api.permissions.protected.has(driveId)).toBe(false);
      expect(api.permissions.grant(driveId, stranger)).toBeUndefined();
    });

    it("lets nobody take over a drive that has an admin", async () => {
      const { api, driveId, setUp } = start({ protected: false });
      await api.permissions.grantPermission(driveId, admin, "ADMIN", admin);
      await setUp(stranger);
      expect(api.permissions.protected.has(driveId)).toBe(false);
      expect(api.permissions.grant(driveId, stranger)).toBeUndefined();
    });

    it("gives nothing to who finds an open publication", async () => {
      const { api, driveId, setUp } = start({ protected: false });
      await setUp(admin, { private: false });
      const before = api.snapshot();
      await expect(setUp(stranger)).resolves.toMatchObject({
        openToEveryone: true,
      });
      expect(api.snapshot()).toEqual(before);
      expect(api.publication(driveId).members).toHaveLength(1);
    });

    it("says that a Switchboard without sign-in is open", async () => {
      const api = createTestApi({ policy: "OPEN" });
      const driveId = api.addDrive();
      const me = { id: "ada", name: "Ada" };
      await expect(
        api.run("mastheadSetUp", { ...SET_UP, driveId, me }),
      ).resolves.toMatchObject({
        openToEveryone: true,
        reason: expect.stringMatching(/doesn't check who people are/) as string,
      });
    });

    it("works where only the Switchboard's admins get in", async () => {
      const api = createTestApi({ policy: "ADMIN_ONLY", admins: [admin] });
      const driveId = api.addDrive();
      await expect(
        api.run("mastheadSetUp", { ...SET_UP, driveId }, admin),
      ).resolves.toMatchObject({ openToEveryone: false });
      await expect(
        api.run("mastheadJoin", { driveId, me: { name: "Sam" } }, stranger),
      ).rejects.toMatchObject(refusal("FORBIDDEN", /open this drive/));
    });
  });

  it("finishes one that broke off before its set-up", async () => {
    const { api, driveId, setUp } = start({ owner: admin });
    const blank = Publication.utils.createDocument();
    api.addDocument(driveId, blank);
    const { publicationId } = await setUp(admin);
    expect(publicationId).toBe(blank.header.id);
    expect(api.publication(driveId).name).toBe("The Daily");
  });

  it("goes by the oldest publication if there is a second one", async () => {
    const { api, driveId, setUp } = start({ owner: admin });
    const { publicationId } = await setUp(admin);
    const second = Publication.reducer(
      Publication.utils.createDocument(),
      Publication.actions.setUp({
        ...SET_UP,
        slug: "second",
        owner: { id: stranger, name: "Sam" },
        at: "2026-12-25T09:00:00.000Z",
      }),
    );
    second.header.createdAtUtcIso = "2999-01-01T00:00:00.000Z";
    api.addDocument(driveId, second);
    await expect(setUp(admin)).resolves.toMatchObject({ publicationId });
    await api.run("mastheadUpdateSettings", { driveId, name: "New" }, admin);
    expect(
      api
        .documents("masthead/publication", driveId)
        .map(({ header, state }) => [
          header.id === publicationId,
          (state as typeof second.state).global.name,
        ]),
    ).toEqual([
      [true, "New"],
      [false, "The Daily"],
    ]);
  });
});

describe("mastheadJoin", () => {
  it("makes a reader an author, once", async () => {
    const { api, driveId } = await createNewsroom();
    const join = (name: string) =>
      api.run("mastheadJoin", { driveId, me: { name } }, reader);
    const joined = { id: reader, name: "Rae", role: "AUTHOR" };
    await expect(join("Rae")).resolves.toEqual(joined);
    await expect(join("Other")).resolves.toEqual(joined);
    expect(api.publication(driveId).members).toHaveLength(4);
  });

  it("changes nothing for an admin", async () => {
    const { api, driveId } = await createNewsroom();
    await expect(
      api.run("mastheadJoin", { driveId, me: { name: "Else" } }, admin),
    ).resolves.toEqual({ id: admin, name: "Ada", role: "ADMIN" });
  });

  it("isn't for strangers on an open drive", async () => {
    const api = createTestApi();
    const driveId = api.addDrive();
    const me = { name: "Sam" };
    await api.run(
      "mastheadSetUp",
      { driveId, ...SET_UP, private: false },
      admin,
    );
    const before = api.snapshot();
    await expect(
      api.run("mastheadJoin", { driveId, me }, stranger),
    ).rejects.toMatchObject(refusal("JOIN_CLOSED", /admin .*add you/));
    expect(api.snapshot()).toEqual(before);
    await api.run(
      "mastheadAddMember",
      { driveId, id: stranger, name: "Sam", role: "AUTHOR" },
      admin,
    );
    await expect(
      api.run("mastheadJoin", { driveId, me }, stranger),
    ).resolves.toMatchObject({ role: "AUTHOR" });
  });

  it("needs a publication", async () => {
    const api = createTestApi();
    const driveId = api.addDrive({ owner: admin });
    await expect(
      api.run("mastheadJoin", { driveId, me: { name: "Ada" } }, admin),
    ).rejects.toMatchObject(refusal("NOT_SET_UP", /set it up/i));
  });
});

describe("mastheadMe", () => {
  const me = (
    api: Awaited<ReturnType<typeof createNewsroom>>["api"],
    driveId: string,
    person?: string,
  ) => api.run("mastheadMe", { driveId }, person);

  it("tells members who they are", async () => {
    const { api, driveId } = await createNewsroom();
    await expect(me(api, driveId, editor)).resolves.toEqual({
      member: { id: editor, name: "Eli", role: "EDITOR" },
      maySetUp: false,
      mayJoin: false,
      reason: null,
    });
  });

  it("tells the others what they may do, or why not", async () => {
    const { api, driveId } = await createNewsroom();
    await expect(me(api, driveId, reader)).resolves.toEqual({
      member: null,
      maySetUp: false,
      mayJoin: true,
      reason: null,
    });
    await expect(me(api, driveId, stranger)).resolves.toEqual({
      member: null,
      maySetUp: false,
      mayJoin: false,
      reason: expect.stringMatching(/can't open this drive/) as string,
    });
    await expect(me(api, driveId)).resolves.toMatchObject({
      mayJoin: false,
      reason: expect.stringMatching(/^Sign in/) as string,
    });
  });

  it("tells who may set up", async () => {
    const api = createTestApi();
    const driveId = api.addDrive({ owner: admin });
    await api.permissions.grantPermission(driveId, reader, "READ", admin);
    await expect(me(api, driveId, admin)).resolves.toMatchObject({
      maySetUp: true,
      reason: null,
    });
    await expect(me(api, driveId, reader)).resolves.toMatchObject({
      maySetUp: false,
      mayJoin: false,
      reason: expect.stringMatching(/change this drive/) as string,
    });
  });

  it("says why nobody joins an open drive by themselves", async () => {
    const api = createTestApi();
    const driveId = api.addDrive();
    await api.run(
      "mastheadSetUp",
      { driveId, ...SET_UP, private: false },
      admin,
    );
    await expect(me(api, driveId, stranger)).resolves.toMatchObject({
      mayJoin: false,
      reason: expect.stringMatching(/add you/) as string,
    });
  });
});
