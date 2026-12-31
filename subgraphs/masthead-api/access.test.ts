import type { Action } from "document-model";
import { fingerprint } from "../../document-models/post/fingerprint.js";
import { Post } from "../../document-models/post/index.js";
import { Publication } from "../../document-models/publication/index.js";
import { rulesOf } from "../../lib/publication.js";
import { EngineDouble } from "./engine/testing.js";
import {
  createNewsroom,
  createTestApi,
  furnished,
  NEW,
  PEOPLE,
  refusal,
} from "./testing.js";
import { dated, newSigner, signed } from "./testing-reactor.js";

const { admin, editor, author, reader, stranger } = PEOPLE;

// The link that somebody pastes is loaded, and here nothing leaves the computer.
vi.mock("./publishing/files.js", async (original) => ({
  ...(await original()),
  fetchPublic: (url: string) =>
    Promise.resolve({ answer: new Response("ok"), url }),
}));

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
const withoutEngine = () => furnished();
const withWebhook = () => withChannel("webhook", ["address", "secret"]);
const withX = () => withChannel("x", ["client_id", "client_secret"]);

describe("who may do what", () => {
  afterEach(() => void vi.useRealTimers());
  type Ids = Omit<Awaited<ReturnType<typeof room>>, "api" | "driveId">;
  const ALL = [admin, editor, author, reader, stranger];
  const slotAt = "2099-01-05T08:00:00.000Z";
  const IMAGE = "https://images.example/a.png";
  const by = { id: author };
  const at = new Date(0).toISOString();

  /** The furnished newsroom, with a draft and a post that is approved. */
  async function room(start = withoutEngine) {
    const { api, driveId, ...ids } = await start();
    const newPost = async () => {
      const args = { driveId, title: "News", status: "DRAFT" };
      const origin = crypto.randomUUID();
      const { postId } = await api.run<{ postId: string }>(
        "mastheadCreatePost",
        { ...args, origin },
        author,
      );
      return postId;
    };
    const [postId, approvedId] = [await newPost(), await newPost()];
    const play = (...steps: Action[]) =>
      api.write(approvedId, ...steps.map((step) => dated(step, Date.now())));
    await play(
      Post.actions.editContent({
        ...{ body: `Text ![a](${IMAGE})`, slug: "news", by, at },
      }),
      Post.actions.setDestinations({
        destinations: [{ channelId: "blog", role: "MAIN", delayMinutes: 0 }],
        ...{ by, at },
      }),
      Post.actions.submit({ by, at }),
    );
    const post = api
      .documents("masthead/post", driveId)
      .find(({ header }) => header.id === approvedId);
    if (!Post.utils.isDocumentOfType(post)) throw new Error("no post");
    const rules = rulesOf(api.publication(driveId));
    await play(
      Post.actions.review({
        ...{ id: "1", verdict: "APPROVE" },
        contentHash: fingerprint(post.state.global),
        rules: { ...rules, reviewers: [...rules.reviewers] },
        ...{ by: { id: editor }, at },
      }),
    );
    const plan = { postId: approvedId, slotAt };
    await api.run("mastheadSchedule", plan, editor);

    // One that is on the blog, while nobody knows what became of it elsewhere.
    const letter = { moduleId: "substack", address: "https://a.example" };
    const letterId = await api.run<string>(
      "mastheadAddChannel",
      { driveId, name: "Letter", ...letter },
      admin,
    );
    const openId = await newPost();
    const places = [
      { channelId: "blog", role: "MAIN" as const, delayMinutes: 0 },
      { channelId: letterId, role: "COPY" as const, delayMinutes: 0 },
    ];
    const stateOf = (id: string) => {
      const found = api
        .documents("masthead/post", driveId)
        .find(({ header }) => header.id === id);
      if (!Post.utils.isDocumentOfType(found)) throw new Error("no post");
      return found.state.global;
    };
    const { actions } = Post;
    // As they are: `dated` would put the approval after the slot.
    const step = (...steps: Action[]) => api.write(openId, ...steps);
    await step(
      actions.editContent({ body: "Text", slug: "open", by, at }),
      actions.setDestinations({ destinations: places, by, at }),
      actions.submit({ by, at }),
    );
    const contentHash = fingerprint(stateOf(openId));
    const today = { ...rules, reviewers: [...rules.reviewers] };
    const said = { contentHash, rules: today };
    const past = new Date(1000).toISOString();
    const record = (channelId: string, status: "SENT" | "UNCLEAR") =>
      actions.recordDelivery({ channelId, status, attempts: 1, at: past });
    await step(
      actions.review({
        ...{ id: "1", verdict: "APPROVE", ...said },
        ...{ by: { id: editor }, at },
      }),
      actions.schedule({ slotAt: past, by, at }),
      actions.startPublishing({
        ...said,
        deliveries: places.map(({ channelId }) => ({
          ...{ channelId, status: "QUEUED" as const },
        })),
        at: past,
      }),
      record("blog", "SENT"),
      record(letterId, "UNCLEAR"),
    );
    const open = { postId: openId, channelId: letterId, seenAt: past };
    /** When something has happened in the newsroom last, at the latest. */
    const last = Math.max(
      Date.now(),
      ...api
        .documents("masthead/post", driveId)
        .map(({ header }) => Date.parse(header.lastModifiedAtUtcIso)),
    );
    return { api, driveId, ...ids, postId, approvedId, last, open };
  }

  /** For each mutation, whom it lets through, and with which arguments. */
  const TABLE: Record<
    string,
    {
      may: string[];
      args?: (
        ids: Ids,
        person: string,
      ) => Record<string, unknown> | Promise<Record<string, unknown>>;
      /** Another newsroom to start from. */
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
    mastheadSetSite: {
      may: [admin],
      args: () => ({ address: "https://blog.example.com/{slug}" }),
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
    mastheadReplan: {
      may: [admin],
      args: ({ slotId }) => ({
        slot: { id: slotId, weekday: 2, time: "10:00" },
        seen: [],
      }),
    },
    mastheadLookAt: {
      may: [admin, editor, author],
      args: ({ postId }) => ({ postId, isWriting: true }),
    },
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
    mastheadCreatePost: {
      may: [admin, editor, author],
      args: () => ({
        ...{ origin: crypto.randomUUID(), title: "News", status: "IDEA" },
      }),
    },
    // Whom the reactor lets do what is in `door.test.ts`.
    mastheadSend: {
      may: [admin, editor, author],
      args: async ({ postId, last }, person) => {
        const input = { id: "1", text: "Hm", by: { id: person }, at };
        // The dates of new policies run ahead when many are made in a row.
        vi.useFakeTimers({ toFake: ["Date"], now: last + 50 });
        const comment = dated(Post.actions.addComment(input), last + 50);
        const signer = await newSigner(person);
        return { postId, actions: await signed(signer, postId, [comment]) };
      },
    },
    mastheadSchedule: {
      may: [admin, editor],
      args: ({ postId }) => ({ postId, slotAt }),
    },
    mastheadUnschedule: {
      may: [admin, editor],
      args: ({ approvedId }) => ({ postId: approvedId }),
    },
    mastheadPublishNow: {
      may: [admin, editor],
      args: ({ approvedId }) => ({ postId: approvedId }),
    },
    mastheadSwapSlots: {
      may: [admin, editor],
      args: ({ postId, approvedId }) => ({ postA: postId, postB: approvedId }),
    },
    mastheadRetryDelivery: { may: [admin, editor], args: ({ open }) => open },
    mastheadConfirmDelivery: { may: [admin, editor], args: ({ open }) => open },
    mastheadSaveLink: {
      may: [admin, editor],
      args: ({ open }) => ({ ...open, url: "https://a.example/1" }),
    },
    mastheadSkipDelivery: { may: [admin, editor], args: ({ open }) => open },
    mastheadTakeOffBlog: {
      may: [admin, editor],
      args: ({ open: { postId } }) => ({ postId }),
    },
    mastheadCopyImage: {
      // The post is the author's.
      may: [admin, editor, author],
      args: ({ approvedId: postId }) => ({ postId, address: IMAGE }),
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
    const { may, args, room: start } = row;
    if (may.length > 0) {
      it("lets in who may", async () => {
        for (const person of may) {
          const { api, driveId, ...ids } = await room(start);
          const more = await args?.(ids, person);
          await expect(
            api.run(name, { driveId, ...more }, person),
          ).resolves.toBeTruthy();
        }
      });
    }

    it("refuses everyone else, and leaves everything as it was", async () => {
      const { api, driveId, ...ids } = await room(start);
      const before = api.snapshot();
      for (const person of ALL.filter((one) => !may.includes(one))) {
        const more = await args?.(ids, person);
        const call = api.run(name, { driveId, ...more }, person);
        await expect(call).rejects.toMatchObject({
          extensions: {
            code: expect.stringMatching(
              /^(FORBIDDEN|NOT_A_MEMBER|POST_NOT_FOUND)$/,
            ) as string,
          },
        });
      }
      expect(api.snapshot()).toEqual(before);
    });

    it("asks who isn't signed in to sign in", async () => {
      const { api, driveId, ...ids } = await room(start);
      const before = api.snapshot();
      const more = await args?.(ids, author);
      const call = api.run(name, { driveId, ...more });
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
      [admin, /Ask whoever looks after your workspace/],
      [stranger, /Ask whoever looks after your workspace/],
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
