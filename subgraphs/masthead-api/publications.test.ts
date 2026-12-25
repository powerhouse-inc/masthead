import { Publication } from "../../document-models/publication/index.js";
import { checkedSettings } from "./publications.js";
import { createNewsroom, createTestApi, PEOPLE } from "./testing.js";

/** Makes the API's next write fail. */
const breakNextWrite = (api: ReturnType<typeof createTestApi>) =>
  api.beforeNextWrite(() => {
    throw new Error("database is gone");
  });

const { admin, editor, author, reader, stranger } = PEOPLE;

const SET_UP = {
  name: "The Daily",
  timezone: "Europe/Berlin",
  language: "en",
  me: { name: "Ada" },
};

type SetUpResult = {
  publicationId: string;
  openToEveryone: boolean;
  reason: string | null;
};

/** What the caller of a refused call gets. */
const refusal = (code: string, message: RegExp) => ({
  extensions: { code },
  message: expect.stringMatching(message) as string,
});

/** A newsroom with a slot, a preset and a hand-off channel. */
async function furnished() {
  const { api, driveId } = await createNewsroom();
  const run = (name: string, args: object) =>
    api.run<string>(name, { driveId, ...args }, admin);
  const channelId = await run("mastheadAddChannel", {
    moduleId: "substack",
    name: "Letter",
    address: "https://daily.substack.com",
  });
  const presetId = await run("mastheadSavePreset", {
    name: "Everywhere",
    destinations: [
      { channelId: "blog", role: "MAIN", delayMinutes: 0 },
      { channelId, role: "COPY", delayMinutes: 0 },
    ],
  });
  const slotId = await run("mastheadSaveSlot", { weekday: 1, time: "09:00" });
  return { api, driveId, channelId, presetId, slotId };
}

describe("who may do what", () => {
  type Ids = { channelId: string; presetId: string; slotId: string };
  const ALL = [admin, editor, author, reader, stranger];

  /** For each mutation, whom it lets through, and with which arguments. */
  const TABLE: Record<
    string,
    { may: string[]; args?: (ids: Ids) => Record<string, unknown> }
  > = {
    mastheadSetUp: { may: [admin], args: () => SET_UP },
    mastheadJoin: {
      may: [admin, editor, author, reader],
      args: () => ({ me: { name: "Rae" } }),
    },
    mastheadUpdateSettings: { may: [admin], args: () => ({ tagline: "New" }) },
    mastheadSetReviewRules: {
      may: [admin],
      args: () => ({ requiredApprovals: 2, allowSelfApproval: false }),
    },
    mastheadSetAiSettings: {
      may: [admin],
      args: () => ({ monthlyBudgetUsd: 5 }),
    },
    mastheadAddMember: {
      may: [admin],
      args: () => ({ id: stranger, name: "Sam", role: "ADMIN" }),
    },
    mastheadSetMemberRole: {
      may: [admin],
      args: () => ({ id: author, role: "ADMIN" }),
    },
    mastheadRenameMember: {
      may: [admin],
      args: () => ({ id: admin, name: "Renamed" }),
    },
    mastheadRemoveMember: { may: [admin], args: () => ({ id: author }) },
    mastheadSaveSlot: {
      may: [admin],
      args: () => ({ weekday: 2, time: "10:00" }),
    },
    mastheadRemoveSlot: {
      may: [admin],
      args: ({ slotId }) => ({ id: slotId }),
    },
    mastheadSavePreset: {
      may: [admin],
      args: () => ({
        name: "Blog only",
        destinations: [{ channelId: "blog", role: "MAIN", delayMinutes: 0 }],
      }),
    },
    mastheadRemovePreset: {
      may: [admin],
      args: ({ presetId }) => ({ id: presetId }),
    },
    mastheadAddChannel: {
      may: [admin],
      args: () => ({
        moduleId: "substack",
        name: "Second",
        address: "https://second.substack.com",
      }),
    },
    mastheadRenameChannel: {
      may: [admin],
      args: ({ channelId }) => ({ id: channelId, name: "Renamed" }),
    },
    mastheadSetChannelEnabled: {
      may: [admin],
      args: ({ channelId }) => ({ id: channelId, enabled: false }),
    },
    mastheadRemoveChannel: {
      may: [admin],
      args: ({ channelId }) => ({ id: channelId }),
    },
  };

  it("has a row for every mutation", () => {
    expect(Object.keys(TABLE).sort()).toEqual(
      createTestApi().mutations.toSorted(),
    );
  });

  describe.each(Object.entries(TABLE))("%s", (name, { may, args }) => {
    it.each(
      Object.entries(PEOPLE).filter(([, person]) => may.includes(person)),
    )("lets in the %s", async (_who, person) => {
      const { api, driveId, ...ids } = await furnished();
      await expect(
        api.run(name, { driveId, ...args?.(ids) }, person),
      ).resolves.toBeTruthy();
    });

    it("refuses everyone else, and leaves everything as it was", async () => {
      const { api, driveId, ...ids } = await furnished();
      const before = api.snapshot();
      for (const person of ALL.filter((one) => !may.includes(one))) {
        const call = api.run(name, { driveId, ...args?.(ids) }, person);
        await expect(call).rejects.toMatchObject({
          extensions: {
            code: expect.stringMatching(/^(FORBIDDEN|NOT_A_MEMBER)$/) as string,
          },
        });
      }
      expect(api.snapshot()).toEqual(before);
    });

    it("asks who isn't signed in to sign in, whoever they say they are", async () => {
      const { api, driveId, ...ids } = await furnished();
      const before = api.snapshot();
      const call = api.run(name, {
        driveId,
        ...args?.(ids),
        me: { id: admin, name: "Ada" },
      });
      await expect(call).rejects.toMatchObject(
        refusal("UNAUTHENTICATED", /^Sign in to /),
      );
      expect(api.snapshot()).toEqual(before);
    });
  });
});

describe("who is calling", () => {
  it("is the signed-in address, not the claimed one", async () => {
    const { api, driveId } = await createNewsroom();
    const me = { id: admin, name: "Ada" };
    await expect(
      api.run("mastheadUpdateSettings", { driveId, name: "Mine", me }, author),
    ).rejects.toMatchObject(refusal("FORBIDDEN", /admin/));
    await expect(
      api.run("mastheadMe", { driveId, me }, author),
    ).resolves.toMatchObject({ member: { id: author, role: "AUTHOR" } });
  });

  it("is the same in capitals", async () => {
    const { api, driveId } = await createNewsroom();
    const shouted = admin.toUpperCase().replace("0X", "0x");
    await api.run("mastheadUpdateSettings", { driveId, name: "B" }, shouted);
    expect(api.publication(driveId).name).toBe("B");
  });

  it("is whoever they say on a Switchboard without sign-in", async () => {
    const api = createTestApi({ policy: "OPEN" });
    const driveId = api.addDrive();
    const run = (name: string, args: object) =>
      api.run(name, { driveId, ...args });
    await run("mastheadSetUp", { ...SET_UP, me: { id: "ada", name: "Ada" } });
    await run("mastheadJoin", { me: { id: "bo", name: "Bo" } });
    expect(api.publication(driveId).members).toMatchObject([
      { id: "ada", role: "ADMIN" },
      { id: "bo", role: "AUTHOR" },
    ]);
    await expect(
      run("mastheadUpdateSettings", { name: "Mine", me: { id: "bo" } }),
    ).rejects.toMatchObject(refusal("FORBIDDEN", /admin/));
    await expect(run("mastheadJoin", { me: { id: " " } })).rejects.toThrow(
      /name/,
    );
  });

  it("is told by mastheadFeatures to matter or not", async () => {
    await expect(createTestApi().run("mastheadFeatures")).resolves.toEqual({
      checksIdentity: true,
    });
    await expect(
      createTestApi({ policy: "OPEN" }).run("mastheadFeatures"),
    ).resolves.toEqual({ checksIdentity: false });
  });
});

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

describe("settings", () => {
  it("change only where they are given", async () => {
    const { api, driveId } = await createNewsroom();
    const run = (name: string, args: object) =>
      api.run(name, { driveId, ...args }, admin);
    await run("mastheadUpdateSettings", {
      tagline: "All of it",
      slug: "daily",
      language: "pt-br",
      timezone: "Asia/Kolkata",
      styleGuide: "Short sentences.",
    });
    await run("mastheadSetReviewRules", {
      requiredApprovals: 2,
      allowSelfApproval: true,
    });
    await run("mastheadSetAiSettings", {
      textModel: "a/b",
      monthlyBudgetUsd: 7.5,
    });
    expect(api.publication(driveId)).toMatchObject({
      name: "The Daily",
      tagline: "All of it",
      slug: "daily",
      language: "pt-BR",
      timezone: "Asia/Kolkata",
      styleGuide: "Short sentences.",
      requiredApprovals: 2,
      allowSelfApproval: true,
      textModel: "a/b",
      imageModel: null,
      monthlyBudgetUsd: 7.5,
    });
  });

  it("from two people at once are both kept", async () => {
    const { api, driveId } = await createNewsroom();
    await Promise.all([
      api.run("mastheadUpdateSettings", { driveId, tagline: "New" }, admin),
      api.run("mastheadUpdateSettings", { driveId, name: "Newer" }, admin),
      api.run(
        "mastheadSaveSlot",
        { driveId, weekday: 1, time: "09:00" },
        admin,
      ),
    ]);
    expect(api.publication(driveId)).toMatchObject({
      name: "Newer",
      tagline: "New",
      slots: [{ weekday: 1 }],
    });
  });

  it("refuse a slug that another publication has", async () => {
    const { api, driveId } = await createNewsroom();
    const other = api.addDrive({ owner: stranger });
    await api.run(
      "mastheadSetUp",
      { ...SET_UP, driveId: other, name: "Other" },
      stranger,
    );
    const update = (slug: string) =>
      api.run("mastheadUpdateSettings", { driveId, slug }, admin);
    const before = api.snapshot();
    await expect(update("other")).rejects.toMatchObject(
      refusal("SLUG_TAKEN", /taken.*another/),
    );
    expect(api.snapshot()).toEqual(before);
    // Its own is fine.
    await update("the-daily");
  });

  it("don't give one slug to two publications at once", async () => {
    const api = createTestApi();
    const drives = await Promise.all(
      ["One", "Two"].map(async (name) => {
        const driveId = api.addDrive({ owner: admin });
        await api.run("mastheadSetUp", { ...SET_UP, driveId, name }, admin);
        return driveId;
      }),
    );
    const results = await Promise.allSettled(
      drives.map((driveId) =>
        api.run("mastheadUpdateSettings", { driveId, slug: "same" }, admin),
      ),
    );
    expect(results.map(({ status }) => status).toSorted()).toEqual([
      "fulfilled",
      "rejected",
    ]);
  });

  it.each([
    ["mastheadUpdateSettings", { timezone: "Mars/Base" }, "UNKNOWN_TIMEZONE"],
    ["mastheadUpdateSettings", { language: "x y" }, "UNKNOWN_LANGUAGE"],
    ["mastheadUpdateSettings", { name: " " }, "BLANK_NAME"],
    ["mastheadUpdateSettings", { slug: "Not A Slug" }, "INVALID_SLUG"],
    [
      "mastheadSetReviewRules",
      { requiredApprovals: 6, allowSelfApproval: true },
      "INVALID_RULES",
    ],
    ["mastheadSetAiSettings", { monthlyBudgetUsd: -1 }, "INVALID_BUDGET"],
  ])("%s refuses %o", async (name, args, code) => {
    const { api, driveId } = await createNewsroom();
    const before = api.snapshot();
    await expect(
      api.run(name, { driveId, ...args }, admin),
    ).rejects.toMatchObject({ extensions: { code } });
    expect(api.snapshot()).toEqual(before);
  });
});

describe("slots and presets", () => {
  it("are added, changed and removed", async () => {
    const { api, driveId, presetId, slotId } = await furnished();
    const run = (name: string, args: object) =>
      api.run(name, { driveId, ...args }, admin);
    await expect(
      run("mastheadSaveSlot", {
        id: slotId,
        weekday: 5,
        time: "17:30",
        label: "Weekend",
        presetId,
      }),
    ).resolves.toBe(slotId);
    await run("mastheadSavePreset", {
      id: presetId,
      name: "Blog",
      destinations: [{ channelId: "blog", role: "MAIN", delayMinutes: 0 }],
    });
    const { slots, presets } = api.publication(driveId);
    expect(slots).toEqual([
      { id: slotId, weekday: 5, time: "17:30", label: "Weekend", presetId },
    ]);
    expect(presets).toMatchObject([{ id: presetId, name: "Blog" }]);

    await run("mastheadRemovePreset", { id: presetId });
    expect(api.publication(driveId)).toMatchObject({
      presets: [],
      slots: [{ presetId: null }],
    });
    await run("mastheadRemoveSlot", { id: slotId });
    expect(api.publication(driveId).slots).toEqual([]);
  });

  const TEASER = { channelId: "blog", role: "TEASER", delayMinutes: 0 };
  it.each([
    [
      "mastheadSaveSlot",
      { id: "gone", weekday: 1, time: "09:00" },
      "SLOT_NOT_FOUND",
    ],
    ["mastheadSaveSlot", { weekday: 8, time: "09:00" }, "INVALID_TIME"],
    ["mastheadRemoveSlot", { id: "gone" }, "SLOT_NOT_FOUND"],
    [
      "mastheadSavePreset",
      { id: "gone", name: "P", destinations: [] },
      "PRESET_NOT_FOUND",
    ],
    [
      "mastheadSavePreset",
      { name: "P", destinations: [TEASER] },
      "MAIN_PLACE_NEEDED",
    ],
    ["mastheadRemovePreset", { id: "gone" }, "PRESET_NOT_FOUND"],
    ["mastheadRenameChannel", { id: "gone", name: "N" }, "CHANNEL_NOT_FOUND"],
    [
      "mastheadSetChannelEnabled",
      { id: "gone", enabled: true },
      "CHANNEL_NOT_FOUND",
    ],
    ["mastheadRemoveChannel", { id: "gone" }, "CHANNEL_NOT_FOUND"],
    ["mastheadRemoveChannel", { id: "blog" }, "BUILT_IN_CHANNEL"],
  ])("%s refuses %o in plain words", async (name, args, code) => {
    const { api, driveId } = await createNewsroom();
    const before = api.snapshot();
    const error = await api
      .run(name, { driveId, ...args }, admin)
      .catch((thrown: unknown) => thrown as Error);
    expect(error).toMatchObject({ extensions: { code } });
    expect((error as Error).message).not.toMatch(/gone|\bid\b/);
    expect(api.snapshot()).toEqual(before);
  });
});

describe("channels", () => {
  const add = async (args: object) => {
    const { api, driveId } = await createNewsroom();
    const before = api.snapshot();
    const call = api.run<string>(
      "mastheadAddChannel",
      { driveId, name: "Letter", ...args },
      admin,
    );
    return { api, driveId, before, call };
  };

  it("that hand off are connected at once, with their address", async () => {
    const { api, driveId, call } = await add({
      moduleId: "substack",
      address: " https://Daily.substack.com/?utm_source=x#top ",
    });
    const id = await call;
    expect(api.publication(driveId).channels.at(-1)).toEqual({
      id,
      moduleId: "substack",
      name: "Letter",
      enabled: true,
      connectionState: "CONNECTED",
      accountLabel: null,
      settings: [{ key: "address", value: "https://daily.substack.com" }],
    });
  });

  it.each([
    [{ moduleId: " " }, "UNKNOWN_MODULE", /Choose/],
    [{ moduleId: "nope" }, "UNKNOWN_MODULE", /Choose/],
    [{ moduleId: "blog" }, "BUILT_IN_CHANNEL", /blog/],
    [{ moduleId: "substack" }, "INVALID_ADDRESS", /https:\/\//],
    [
      { moduleId: "substack", address: "http://daily.substack.com" },
      "INVALID_ADDRESS",
      /https:\/\//,
    ],
    [
      { moduleId: "substack", address: "daily" },
      "INVALID_ADDRESS",
      /https:\/\//,
    ],
    [
      { moduleId: "substack", address: "https://ada:hunter2@substack.com" },
      "INVALID_ADDRESS",
      /password/,
    ],
    [
      { moduleId: "blog", address: "https://example.com" },
      "ADDRESS_NOT_USED",
      /address/,
    ],
  ])("refuse %o", async (args, code, message) => {
    const { api, before, call } = await add(args);
    const error = await call.catch((thrown: unknown) => thrown);
    expect(error).toMatchObject(refusal(code, message));
    expect(JSON.stringify(error)).not.toContain("hunter2");
    expect(api.snapshot()).toEqual(before);
  });

  it("refuse a setting that is given twice or has no name", () => {
    expect(checkedSettings([{ key: " a ", value: "1" }])).toEqual([
      { key: "a", value: "1" },
    ]);
    const refused = (keys: string[]) => () =>
      checkedSettings(keys.map((key) => ({ key, value: "s3cret" })));
    expect(refused(["a", "b", "a "])).toThrow(/"a" is given twice/);
    expect(refused([" "])).toThrow(/needs a name/);
  });

  it("are renamed, switched off and removed", async () => {
    const { api, driveId, channelId, presetId } = await furnished();
    const run = (name: string, args: object) =>
      api.run(name, { driveId, id: channelId, ...args }, admin);
    await run("mastheadRenameChannel", { name: "Weekly" });
    await run("mastheadSetChannelEnabled", { enabled: false });
    expect(api.publication(driveId).channels.at(-1)).toMatchObject({
      name: "Weekly",
      enabled: false,
      connectionState: "CONNECTED",
      settings: [{ key: "address", value: "https://daily.substack.com" }],
    });
    await run("mastheadRemoveChannel", {});
    expect(api.publication(driveId)).toMatchObject({
      channels: [{ id: "blog" }],
      presets: [{ id: presetId, destinations: [{ channelId: "blog" }] }],
    });
  });

  it("say which presets need them", async () => {
    const { api, driveId, channelId, presetId } = await furnished();
    const soloId = await api.run(
      "mastheadSavePreset",
      {
        driveId,
        name: "Letter only",
        destinations: [{ channelId, role: "MAIN", delayMinutes: 0 }],
      },
      admin,
    );
    const use = (person: string, id = channelId) =>
      api.run("mastheadChannelUse", { driveId, channelId: id }, person);
    const before = api.snapshot();
    await expect(use(admin)).resolves.toEqual({
      presets: [
        { id: presetId, name: "Everywhere", disappears: false },
        { id: soloId, name: "Letter only", disappears: true },
      ],
    });
    expect(api.snapshot()).toEqual(before);
    await expect(use(editor)).rejects.toMatchObject(
      refusal("FORBIDDEN", /admin/),
    );
    await expect(use(admin, "gone")).rejects.toMatchObject({
      extensions: { code: "CHANNEL_NOT_FOUND" },
    });
  });
});

describe("a write that goes wrong", () => {
  it("is told in plain words, and logged", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { api, driveId } = await createNewsroom();
    breakNextWrite(api);
    const before = api.snapshot();
    await expect(
      api.run("mastheadUpdateSettings", { driveId, name: "New" }, admin),
    ).rejects.toMatchObject(
      refusal("INTERNAL_SERVER_ERROR", /^Something went wrong.*Try again/),
    );
    expect(api.snapshot()).toEqual(before);
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it("shows no stack, which Apollo sends along in development", async () => {
    const { api, driveId } = await createNewsroom();
    for (const [name, person] of [
      ["mastheadRemoveMember", admin],
      ["mastheadRemoveMember", stranger],
    ]) {
      const error = await api
        .run(name, { driveId, id: admin }, person)
        .catch((thrown: unknown) => thrown as Error);
      expect((error as Error).stack).toBe((error as Error).message);
    }
  });

  it("is refused when someone else changed it in between", async () => {
    const { api, driveId, slotId } = await furnished();
    // Someone with write on the drive removes the slot past the API.
    api.beforeNextWrite((id) =>
      api.write(id, Publication.actions.removeSlot({ id: slotId })),
    );
    await expect(
      api.run("mastheadRemoveSlot", { driveId, id: slotId }, admin),
    ).rejects.toMatchObject(refusal("CONFLICT", /Someone else/));
  });
});
