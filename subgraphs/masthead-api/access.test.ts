import { Publication } from "../../document-models/publication/index.js";
import { EngineDouble } from "./engine/testing.js";
import {
  createNewsroom,
  createTestApi,
  furnished,
  NEW,
  PEOPLE,
  refusal,
} from "./testing.js";

const { admin, editor, author, reader, stranger } = PEOPLE;

/** The same with a workflow engine and a channel that is connected. */
async function withChannel(moduleId: string, names: string[]) {
  const { graphqlManager } = new EngineDouble();
  const room = await furnished({ graphqlManager });
  const { api, driveId } = room;
  const run = (name: string, args: object) =>
    api.run<string>(name, { driveId, ...args }, admin);
  const channelId = await run("mastheadAddChannel", { moduleId, name: "New" });
  const fields = names.map((name) => ({ name, value: "x" }));
  await run("mastheadConnect", { channelId, fields });
  return { ...room, channelId };
}
const withWebhook = () => withChannel("webhook", ["address", "secret"]);
const withX = () => withChannel("x", ["client_id", "client_secret"]);

describe("who may do what", () => {
  type Ids = { channelId: string; presetId: string; slotId: string };
  const ALL = [admin, editor, author, reader, stranger];

  /** For each mutation, whom it lets through, and with which arguments. */
  const TABLE: Record<
    string,
    {
      may: string[];
      args?: (ids: Ids) => Record<string, unknown>;
      room?: typeof withWebhook;
    }
  > = {
    // Whom MASTHEAD_FOUNDERS names, and here that is everyone.
    mastheadCreatePublication: {
      may: ALL,
      args: () => ({ ...NEW, origin: crypto.randomUUID() }),
    },
    // For admins of the Switchboard, who aren't among these.
    mastheadProtectDrive: { may: [] },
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
    mastheadConnect: {
      may: [admin],
      args: ({ channelId }) => ({
        channelId,
        fields: ["address", "secret"].map((name) => ({ name, value: "y" })),
      }),
      room: withWebhook,
    },
    mastheadStartSignIn: {
      may: [admin],
      args: ({ channelId }) => ({ channelId }),
      room: withX,
    },
    mastheadCheckChannel: {
      may: [admin],
      args: ({ channelId }) => ({ channelId }),
      room: withWebhook,
    },
    mastheadDisconnect: {
      may: [admin],
      args: ({ channelId }) => ({ channelId }),
      room: withWebhook,
    },
  };

  it("has a row for every mutation", () => {
    // Those of the AI have a table of their own, in `ai-api`.
    const mutations = createTestApi().mutations.filter(
      (name) => !name.startsWith("mastheadAi"),
    );
    expect(Object.keys(TABLE).sort()).toEqual(mutations.sort());
  });

  describe.each(Object.entries(TABLE))("%s", (name, row) => {
    const { may, args, room = furnished } = row;
    if (may.length > 0) {
      it("lets in who may", async () => {
        for (const person of may) {
          const { api, driveId, ...ids } = await room();
          await expect(
            api.run(name, { driveId, ...args?.(ids) }, person),
          ).resolves.toBeTruthy();
        }
      });
    }

    it("refuses everyone else, and leaves everything as it was", async () => {
      const { api, driveId, ...ids } = await room();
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
      const { api, driveId, ...ids } = await room();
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
      // To create a publication, they say their name there, and nothing else.
      if (name === "mastheadCreatePublication") continue;
      expect(api.argumentsOf(name)).not.toContain("me");
    }
    const me = { name: "Ada", id: admin };
    await expect(api.create(stranger, { me })).rejects.toThrow(/"id"/);
  });
});

describe("a publication on a drive that is open", () => {
  const room = async () => {
    const api = createTestApi({ admins: [reader] });
    const { driveId } = await api.create(admin);
    const rename = (person: string) =>
      api.run(
        "mastheadRenameMember",
        { driveId, name: "Mine", id: person },
        person,
      );
    return { api, driveId, rename };
  };

  it("lets nobody do anything until its drive is protected again", async () => {
    const { api, driveId, rename } = await room();
    await api.doors.protect(reader, driveId, false);
    const before = api.snapshot();
    for (const [person, whom] of [
      [reader, /Protect it first/],
      [admin, /Ask whoever runs this Switchboard/],
      [stranger, /Ask whoever runs this Switchboard/],
    ] as const) {
      await expect(rename(person)).rejects.toMatchObject(
        refusal("DRIVE_OPEN", whom),
      );
    }
    expect(api.snapshot()).toEqual(before);
    await api.run("mastheadProtectDrive", { driveId }, reader);
    await rename(admin);
  });

  it("is what giving the drive to somebody means, too", async () => {
    const { api, driveId, rename } = await room();
    await api.permissions.setDocumentOwner(driveId, admin);
    await expect(rename(admin)).rejects.toMatchObject(
      refusal("DRIVE_OPEN", /isn't protected/),
    );
  });
});

describe("a publication on a drive that hangs under another one", () => {
  it.each([false, true])(
    "lets nobody do anything (hidden: %s)",
    async (hides) => {
      const { api, driveId } = await createNewsroom();
      const other = api.addDrive({ owner: stranger });
      api.linkLate(other, driveId);
      if (hides) api.hide(other);
      const before = api.snapshot();
      for (const [name, args] of [
        ["mastheadUpdateSettings", { name: "Mine" }],
        ["mastheadChannelUse", { channelId: "blog" }],
        ["mastheadRemoveMember", { id: author }],
      ] as const) {
        await expect(
          api.run(name, { driveId, ...args }, admin),
        ).rejects.toMatchObject(refusal("DRIVE_LINKED", /Ask them to undo it/));
      }
      expect(api.snapshot()).toEqual(before);
    },
  );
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
