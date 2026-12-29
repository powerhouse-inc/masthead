import { Post } from "../../document-models/post/index.js";
import { findPublication, isPostOf, type DriveId } from "./permissions/find.js";
import {
  createNewsroom,
  furnished,
  PEOPLE,
  refusal,
  type TestApi,
} from "./testing.js";

const { admin, editor, author, reader, stranger } = PEOPLE;
const log = vi.spyOn(console, "error").mockImplementation(() => {});
afterAll(() => log.mockRestore());

interface CreatedPost {
  postId: string;
  revision: number;
  changedAt: string;
  withoutSlot: { code: string; message: string } | null;
}
const BLOG = { channelId: "blog", role: "MAIN", delayMinutes: 0 };
/** A Monday at nine in Berlin, long from now. */
const slotAt = "2099-01-05T08:00:00.000Z";

const creator =
  (api: TestApi, driveId: string) =>
  (args: object = {}, person: string = author) =>
    api.run<CreatedPost>(
      "mastheadCreatePost",
      {
        ...{ driveId, origin: crypto.randomUUID() },
        ...{ title: "News", status: "DRAFT" },
        ...args,
      },
      person,
    );
const postsIn = (api: TestApi, driveId: string) =>
  api
    .documents("masthead/post", driveId)
    .filter((post) => Post.utils.isDocumentOfType(post));

describe("a new post", () => {
  it("is the caller's, complete, and in its place", async () => {
    const { api, driveId, channelId } = await furnished();
    const create = creator(api, driveId);
    const destinations = [BLOG, { channelId, role: "COPY", delayMinutes: 30 }];
    const { postId, changedAt, ...answer } = await create({
      brief: "About the harbour",
      status: "IDEA",
      destinations,
    });
    expect(answer).toEqual({
      ...{ revision: 0, madeOn: 1, contentRevision: 1 },
      ...{ slotAt: null, slotId: null, withoutSlot: null },
    });
    const [post] = postsIn(api, driveId);
    expect(post.header).toMatchObject({ id: postId, name: "Post" });
    expect(changedAt).toBe(post.header.lastModifiedAtUtcIso);
    expect(post.state.global).toMatchObject({
      driveId,
      status: "IDEA",
      title: "News",
      brief: "About the harbour",
      author: { id: author },
      contributors: [{ id: author, approvedBy: [] }],
      destinations: destinations.map((one) => ({
        ...one,
        text: null,
        mediaId: null,
      })),
      body: "",
      schedule: null,
    });
    const publication = await findPublication(driveId as DriveId);
    await expect(isPostOf(post, publication as never)).resolves.toBe(true);
    expect(api.listed(driveId).map(({ id }) => id)).toContain(postId);
  });

  it("can begin with a text, which is a draft that nobody has approved", async () => {
    const { api, driveId } = await furnished();
    const { postId, ...answer } = await creator(
      api,
      driveId,
    )({
      ...{ status: "IDEA", body: "The harbour opens.", aiAssisted: true },
      destinations: [BLOG],
    });
    expect(answer).toMatchObject({ madeOn: 2, contentRevision: 2 });
    const [post] = postsIn(api, driveId);
    expect(post.header.id).toBe(postId);
    expect(post.state.global).toMatchObject({
      ...{ status: "DRAFT", body: "The harbour opens.", aiAssisted: true },
      contributors: [{ id: author, approvedBy: [] }],
      ...{ reviews: [], approvedAt: null },
    });
  });

  it("is for members only", async () => {
    const { api, driveId } = await createNewsroom();
    const create = creator(api, driveId);
    const before = api.snapshot();
    await expect(create({}, reader)).rejects.toMatchObject(
      refusal("NOT_A_MEMBER", /Ask an admin/),
    );
    await expect(create({}, stranger)).rejects.toMatchObject(
      refusal("FORBIDDEN", /can't open/),
    );
    expect(api.snapshot()).toEqual(before);
  });

  it("isn't for somebody who is being removed at that moment", async () => {
    const { api, driveId } = await createNewsroom();
    const [removed, created] = await Promise.allSettled([
      api.run("mastheadRemoveMember", { driveId, id: author }, admin),
      creator(api, driveId)(),
    ]);
    expect(removed.status).toBe("fulfilled");
    expect(created).toMatchObject({
      status: "rejected",
      reason: { extensions: { code: "FORBIDDEN" } },
    });
    expect(postsIn(api, driveId)).toEqual([]);
  });

  it.each([
    [{ origin: "short" }, "INVALID_ORIGIN"],
    [{ destinations: [{ ...BLOG, channelId: "gone" }] }, "CHANNEL_NOT_FOUND"],
    [{ destinations: [{ ...BLOG, role: "TEASER" }] }, "MAIN_PLACE_NEEDED"],
    [{ destinations: [BLOG, BLOG] }, "DUPLICATE_DESTINATION"],
    [{ destinations: [{ ...BLOG, role: "POST" }] }, "INVALID"],
    [{ destinations: [{ ...BLOG, delayMinutes: -1 }] }, "INVALID_DELAY"],
    [{ slot: { slotAt: "2020-01-06T08:00:00Z" } }, "INVALID"],
    [{ slot: { slotAt, slotId: "gone" } }, "INVALID"],
    [{ title: "A".repeat(301) }, "TOO_MUCH"],
    [{ brief: "A".repeat(20_001) }, "TOO_MUCH"],
    [{ body: "A".repeat(200_001) }, "TOO_MUCH"],
    [{ destinations: Array.from({ length: 31 }, () => BLOG) }, "TOO_MUCH"],
    [{ title: "A\0" }, "INVALID"],
    [{ brief: "\ud83d" }, "INVALID"],
    [{ body: "A\0" }, "INVALID"],
  ])("isn't made from %o", async (args, code) => {
    const { api, driveId } = await createNewsroom();
    const before = api.snapshot();
    await expect(creator(api, driveId)(args, editor)).rejects.toMatchObject(
      refusal(code, /\.$/),
    );
    expect(api.snapshot()).toEqual(before);
  });

  it("can take a slot, if an editor makes it", async () => {
    const { api, driveId, slotId } = await furnished();
    const create = creator(api, driveId);
    const slot = { slotAt, slotId };
    const before = api.snapshot();
    await expect(create({ slot })).rejects.toMatchObject(
      refusal("FORBIDDEN", /Only an editor/),
    );
    expect(api.snapshot()).toEqual(before);
    await expect(create({ slot }, editor)).resolves.toMatchObject({
      withoutSlot: null,
    });
    expect(postsIn(api, driveId)[0].state.global.schedule).toEqual(slot);
  });

  it("is made, too, if somebody was faster with the slot", async () => {
    const { api, driveId, slotId } = await furnished();
    const create = creator(api, driveId);
    const slot = { slotAt, slotId };
    const both = await Promise.all([
      create({ slot }, editor),
      create({ slot, title: "Late" }, admin),
    ]);
    expect(both.map(({ withoutSlot }) => withoutSlot)).toEqual([
      null,
      {
        code: "SLOT_TAKEN",
        message: expect.stringMatching(/Choose another/) as string,
      },
    ]);
    const posts = postsIn(api, driveId).map(({ state }) => state.global);
    expect(posts).toMatchObject([
      { title: "News", schedule: slot },
      { title: "Late", schedule: null },
    ]);
  });
});

describe("a new post at the time of a slot that another one has", () => {
  it("is made without a time, whether it names the slot or not", async () => {
    const { api, driveId, slotId } = await furnished();
    const create = creator(api, driveId);
    await create({ slot: { slotAt, slotId } }, editor);
    for (const slot of [{ slotAt, slotId }, { slotAt }]) {
      await expect(create({ slot }, editor)).resolves.toMatchObject({
        withoutSlot: { code: "SLOT_TAKEN" },
        slotAt: null,
        slotId: null,
      });
    }
  });
});

describe("a post that is asked for twice", () => {
  const origin = "0123456789abcdef";

  it("is made once", async () => {
    const { api, driveId, slotId } = await furnished();
    const create = creator(api, driveId);
    const args = { origin, slot: { slotAt, slotId } };
    const [once, twice] = await Promise.all([
      create(args, editor),
      create(args, editor),
    ]);
    expect(twice).toEqual(once);
    await expect(create(args, editor)).resolves.toEqual(once);
    expect(postsIn(api, driveId)).toHaveLength(1);
    expect(api.listed(driveId)).toHaveLength(2);
  });

  it("has the revision that it began with, whoever has written in it since", async () => {
    const { api, driveId } = await furnished();
    const create = creator(api, driveId);
    for (const [destinations, first] of [
      [[], 0],
      [[BLOG], 1],
    ] as const) {
      const args = { origin: `${origin}-${first}`, destinations };
      const { postId, ...once } = await create(args);
      expect(once).toMatchObject({ madeOn: first, contentRevision: first });
      const by = { id: editor };
      const at = new Date().toISOString();
      const body = "Eli's text";
      await api.write(postId, Post.actions.editContent({ body, by, at }));
      // Whoever saves on it gets a CONFLICT, and doesn't write over Eli's text.
      await expect(
        create({ ...args, destinations: [BLOG] }),
      ).resolves.toMatchObject({ madeOn: first, contentRevision: first });
    }
  });

  it("stays as it is by then, and says why it has no slot", async () => {
    const { api, driveId, slotId } = await furnished();
    const create = creator(api, driveId);
    const taken = { slotAt, slotId };
    await create({ slot: taken }, editor);
    const args = { origin, slot: taken };
    const { postId } = await create(args, editor);
    const by = { id: editor };
    const at = new Date().toISOString();
    await api.write(postId, Post.actions.editContent({ body: "Text", by, at }));
    await expect(create(args, editor)).resolves.toMatchObject({
      postId,
      withoutSlot: { code: "SLOT_TAKEN" },
    });
    // Also when the time has passed since.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(slotAt) + 1000 });
    try {
      await expect(create(args, editor)).resolves.toMatchObject({
        postId,
        withoutSlot: { code: "INVALID" },
      });
    } finally {
      vi.useRealTimers();
    }
    expect(postsIn(api, driveId)[1].state.global.body).toBe("Text");
  });

  it("keeps the time that somebody has given it since", async () => {
    const { api, driveId, slotId } = await furnished();
    const create = creator(api, driveId);
    const args = { origin, slot: { slotAt, slotId } };
    const { postId } = await create(args, editor);
    const later = "2099-01-06T12:00:00.000Z";
    await api.run("mastheadSchedule", { postId, slotAt: later }, admin);
    // The answer names the time that it really has.
    await expect(create(args, editor)).resolves.toMatchObject({
      withoutSlot: null,
      slotAt: later,
      slotId: null,
    });
    expect(postsIn(api, driveId)[0].state.global.schedule).toEqual({
      slotAt: later,
      slotId: null,
    });
  });

  it("is another one for somebody else, or elsewhere", async () => {
    const { api, driveId } = await createNewsroom();
    const create = creator(api, driveId);
    const elsewhere = await api.create(author);
    const ids = [
      (await create({ origin })).postId,
      (await create({ origin }, editor)).postId,
      (await create({ origin, driveId: elsewhere.driveId })).postId,
    ];
    expect(new Set(ids).size).toBe(3);
  });

  it("is finished, wherever it broke off", async () => {
    for (let step = 1; ; step++) {
      let isOver = false;
      for (const isDone of [false, true]) {
        const { api, driveId, slotId } = await furnished();
        const create = creator(api, driveId);
        const args = {
          origin,
          destinations: [BLOG],
          slot: { slotAt, slotId },
        };
        const goOn = api.stopAt(step, isDone);
        const first = await create(args, editor).catch(() => undefined);
        goOn();
        if (first) isOver = true;
        const { postId, withoutSlot } = await create(args, editor);
        expect(withoutSlot).toBeNull();
        const posts = postsIn(api, driveId);
        expect(posts.map(({ header }) => header.id)).toEqual([postId]);
        expect(posts[0].state.global).toMatchObject({
          title: "News",
          destinations: [{ channelId: "blog" }],
          schedule: { slotAt },
        });
        const publication = await findPublication(driveId as DriveId);
        await expect(isPostOf(posts[0], publication as never)).resolves.toBe(
          true,
        );
        expect(api.listed(driveId).filter(({ id }) => id === postId)).toEqual([
          { id: postId, name: "Post" },
        ]);
      }
      if (isOver) break;
      expect(step).toBeLessThan(100);
    }
  });
});
