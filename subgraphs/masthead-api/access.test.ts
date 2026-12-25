import {
  createNewsroom,
  createTestApi,
  furnished,
  PEOPLE,
  refusal,
  SET_UP,
} from "./testing.js";

const { admin, editor, author, reader, stranger } = PEOPLE;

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
