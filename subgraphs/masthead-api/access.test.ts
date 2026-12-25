import { Publication } from "../../document-models/publication/index.js";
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
    mastheadProtectDrive: { may: [admin] },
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

    it("asks who isn't signed in to sign in", async () => {
      const { api, driveId, ...ids } = await furnished();
      const before = api.snapshot();
      const call = api.run(name, { driveId, ...args?.(ids) });
      await expect(call).rejects.toMatchObject(
        refusal("UNAUTHENTICATED", /^Sign in to /),
      );
      expect(api.snapshot()).toEqual(before);
    });
  });
});

describe("who is calling", () => {
  it("is told by their address, however it is written", async () => {
    const { api, driveId } = await createNewsroom();
    const shouted = admin.toUpperCase().replace("0X", "0x");
    await api.run("mastheadUpdateSettings", { driveId, name: "B" }, shouted);
    expect(api.publication(driveId).name).toBe("B");
  });

  it("can't be claimed in any argument", async () => {
    const { api } = await createNewsroom();
    for (const name of [...api.mutations, "mastheadMe"]) {
      expect(api.argumentsOf(name)).not.toContain("me");
    }
  });
});

describe("a publication on a drive that is open", () => {
  it("lets nobody do anything until its drive is protected again", async () => {
    const { api, driveId } = await createNewsroom();
    await api.permissions.setDocumentProtection(driveId, false);
    const before = api.snapshot();
    for (const [person, whom] of [
      [admin, /Protect it first/],
      [editor, /Ask the drive's owner/],
      [stranger, /Ask the drive's owner/],
    ] as const) {
      const change = { driveId, name: "Mine" };
      await expect(
        api.run("mastheadRenameMember", { ...change, id: person }, person),
      ).rejects.toMatchObject(refusal("DRIVE_OPEN", whom));
    }
    expect(api.snapshot()).toEqual(before);
    await api.run("mastheadProtectDrive", { driveId }, admin);
    await api.run("mastheadUpdateSettings", { driveId, name: "B" }, admin);
  });
});

describe("what the API shows", () => {
  it("is what the caller may read, not what the Switchboard may", async () => {
    // Rae may open the drive, and is in the list, but in no group.
    const { api, driveId } = await createNewsroom();
    const [{ header }] = api.documents("masthead/publication", driveId);
    await api.write(
      header.id,
      Publication.actions.addMember({
        id: reader,
        name: "Rae",
        role: "ADMIN",
        at: "2026-12-25T09:00:00.000Z",
      }),
    );
    await expect(
      api.run("mastheadChannelUse", { driveId, channelId: "blog" }, reader),
    ).rejects.toMatchObject(refusal("NOT_A_MEMBER", /aren't a member/));
    await expect(
      api.run("mastheadMe", { driveId }, reader),
    ).resolves.toMatchObject({ member: null, publicationId: null });
  });
});
