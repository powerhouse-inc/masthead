/** What the page gets of a publication, on a real reactor. */
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import {
  withAnswer,
  type PageCopy,
  type RoomAnswer,
} from "../../../lib/page-copy.js";
import { rulesOf } from "../../../lib/publication.js";
import { publicationLock } from "../access.js";
import type { ApprovedVersion } from "../approved.js";
import { withLock } from "../locks.js";
import { EngineDouble } from "../engine/testing.js";
import { findPublication, type DriveId } from "../permissions/find.js";
import { switchboard } from "../permissions/switchboard.js";
import { postTables } from "../post-tables.js";
import { createNewsroom, PEOPLE, refusal, testDatabase } from "../testing.js";
import {
  createTestReactor,
  signed,
  type Newsroom,
  type Step,
  type TestReactor,
} from "../testing-reactor.js";
import { allFound, forgetFacts } from "./facts.js";
import { afterChange, heardOf, together } from "./news.js";
import { setOutsideImages, type OutsideImage } from "./outside.js";
import { forgetRooms, roomFor } from "./rooms.js";

const { actions } = Post;
const at = "2026-01-01T00:00:00.000Z";
const [ada, eli, bo, rae] = [
  PEOPLE.admin,
  PEOPLE.editor,
  PEOPLE.author,
  PEOPLE.reader,
].map((id) => ({ id }));

let reactor: TestReactor;
let room: Newsroom;
beforeAll(async () => {
  reactor = await createTestReactor({ relationalDb: testDatabase });
}, 60_000);
beforeEach(async () => {
  // One test has another Switchboard, and the last one started counts.
  reactor.activate();
  room = await reactor.newsroom();
});
afterEach(() => {
  vi.unstubAllEnvs();
  setOutsideImages(undefined);
  vi.restoreAllMocks();
});
afterAll(() => reactor.stop());

const ask = (who: { id: string } = ada, args: object = {}) =>
  reactor.run<RoomAnswer>(
    "mastheadRoom",
    { driveId: room.driveId, ...args },
    who.id,
  );
/** Asks for what has changed since the copy, and puts it in. */
const next = async (copy: PageCopy, who: { id: string } = ada) =>
  withAnswer(copy, await ask(who, { since: copy.mark }));
const first = async (who: { id: string } = ada) =>
  withAnswer(null, await ask(who));

const edit = (by: { id: string }, input: object): Step =>
  actions.editContent({ ...input, by, at });
const comment = (by: { id: string }): Step =>
  actions.addComment({ id: crypto.randomUUID(), text: "Hm", by, at });
const post = async (title = "Hello", by = bo) =>
  (
    await reactor.run<{ postId: string }>(
      "mastheadCreatePost",
      {
        ...{ driveId: room.driveId, origin: crypto.randomUUID(), title },
        status: "DRAFT",
        destinations: [{ channelId: "blog", role: "MAIN", delayMinutes: 0 }],
      },
      by.id,
    )
  ).postId;
const slug = () => `news-${crypto.randomUUID().slice(0, 8)}`;
const review = async (by: { id: string }): Promise<Step> => {
  const { reviewers, ...rules } = rulesOf(
    (await findPublication(room.driveId))!.state.global,
  );
  return (state) =>
    actions.review({
      id: crypto.randomUUID(),
      verdict: "APPROVE",
      contentHash: fingerprint(state),
      rules: { ...rules, reviewers: [...reviewers] },
      by,
      at,
    });
};
async function approvedPost() {
  const postId = await post();
  await reactor.send(postId, bo.id, [
    edit(bo, { title: "News", slug: slug(), body: "Bo wrote this." }),
    actions.submit({ by: bo, at }),
  ]);
  await reactor.send(postId, eli.id, [await review(eli)]);
  return postId;
}

describe("mastheadRoom", () => {
  it("has the publication, its posts and who asks, as they are", async () => {
    const postId = await approvedPost();
    await reactor.send(postId, eli.id, [
      edit(eli, { body: "Bo wrote this. Eli did, too." }),
    ]);
    const answer = await ask(bo);
    const document = await reactor.readPost(postId);
    const publication = await findPublication(room.driveId);
    expect(answer).toMatchObject({
      isAll: true,
      from: null,
      me: { id: bo.id, name: "Bo", role: "AUTHOR" },
      publication: {
        id: room.publicationId,
        revision: publication!.header.revision.global,
        state: publication!.state.global,
        rules: { requiredApprovals: 1, allowSelfApproval: false },
      },
      ...{ gone: [], here: [] },
    });
    expect(answer.publication!.rules.reviewers.toSorted()).toEqual(
      [ada.id, eli.id].sort(),
    );
    expect(Math.abs(Date.parse(answer.time) - Date.now())).toBeLessThan(2000);
    expect(answer.posts).toEqual([
      {
        id: postId,
        revision: document.header.revision.global,
        changedAt: document.header.lastModifiedAtUtcIso,
        state: document.state.global,
        approved: await reactor.run<ApprovedVersion>(
          "mastheadApproved",
          { postId },
          bo.id,
        ),
        authors: {
          title: [{ by: bo.id, length: 4 }],
          slug: [{ by: bo.id, length: 13 }],
          ...{ excerpt: [], tags: [], brief: [], "text:blog": [] },
          body: [
            { by: bo.id, length: 15 },
            { by: eli.id, length: 13 },
          ],
        },
        changedBy: eli.id,
        ...{ outside: [], mayBeOut: [] },
      },
    ]);
  });

  it("gives only what has changed since, and nothing if nothing has", async () => {
    const [one, two] = [await post("One"), await post("Two")];
    const all = await ask();
    const same = await ask(ada, { since: all.mark });
    expect(same).toMatchObject({
      ...{ isAll: false, mark: all.mark, publication: null, around: null },
      ...{ posts: [], gone: [] },
    });
    await reactor.send(two, eli.id, [comment(eli)]);
    const news = await ask(ada, { since: all.mark });
    expect(news.posts.map(({ id }) => id)).toEqual([two]);
    expect(news.publication).toBeNull();
    await room.run("mastheadSaveSlot", { weekday: 1, time: "09:00" });
    const more = await ask(ada, { since: news.mark });
    expect(more.posts).toEqual([]);
    expect(more.publication?.state.slots).toHaveLength(1);
    // From the first on, all of it.
    const both = withAnswer(
      withAnswer(null, all),
      await ask(ada, { since: all.mark }),
    );
    expect(both.posts.get(one)).toBe(all.posts.find(({ id }) => id === one));
    expect(both).toMatchObject({ publication: more.publication });
  });

  it("reads no document again if nothing has changed", async () => {
    await post();
    let copy = await first();
    const { read } = switchboard().client;
    // The look at the drive, which counts for a while.
    await ask(ada, { since: copy.mark });
    const spies = [
      vi.spyOn(read, "get"),
      vi.spyOn(read, "getMany"),
      vi.spyOn(read, "find"),
      vi.spyOn(read, "getOperations"),
    ];
    for (let count = 0; count < 5; count++) copy = await next(copy);
    expect(spies.map(({ mock }) => mock.calls.length)).toEqual([0, 0, 0, 0]);
  });

  it("looks the drive up once in 10 seconds, and asks each time who may open it", async () => {
    const { client, subgraph } = reactor;
    const spies = [
      vi.spyOn(client.read, "resolveIdOrSlug"),
      vi.spyOn(client.write, "describe"),
      vi.spyOn(subgraph, "canReadDocument"),
    ];
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    const look = () =>
      reactor.run("mastheadLookAt", { driveId: room.driveId }, ada.id);
    /** How often the drive was looked up, and who may open it. */
    const counted = async (...tasks: (() => Promise<unknown>)[]) => {
      for (const spy of spies) spy.mockClear();
      for (const task of tasks) await task();
      const [byQuery, byMutation, rights] = spies.map(
        ({ mock }) =>
          mock.calls.filter(([id]) => (id as string) === room.driveId).length,
      );
      return { lookups: byQuery + byMutation, rights };
    };
    for (const task of [ask, look]) {
      forgetRooms();
      expect(await counted(() => task())).toEqual({ lookups: 1, rights: 1 });
    }
    clock.mockReturnValue(start + 9_999);
    const polls = Array.from({ length: 5 }, () => [() => ask(), look]).flat();
    expect(await counted(...polls)).toEqual({ lookups: 0, rights: 10 });
    clock.mockReturnValue(start + 10_000);
    expect(await counted(...polls)).toEqual({ lookups: 1, rights: 10 });
  });

  it("finds the drive by a slug, too, also once it has a room", async () => {
    await ask();
    const lookup = vi
      .spyOn(reactor.client.read, "resolveIdOrSlug")
      .mockResolvedValueOnce(room.driveId);
    const { publication } = await ask(ada, { driveId: "our-drive" });
    expect(publication!.id).toBe(room.publicationId);
    expect(lookup).toHaveBeenCalledWith("our-drive");
  });

  it("refuses others in the same words with a room as without one", async () => {
    await reactor.permissions.grantPermission(
      ...([room.driveId, PEOPLE.stranger, "READ", ada.id] as const),
    );
    for (const [id, code, message] of [
      [PEOPLE.stranger, "NOT_A_MEMBER", /You aren't a member/],
      [`0x${"77".repeat(20)}`, "FORBIDDEN", /can't open this drive/],
    ] as const) {
      forgetRooms();
      const without = await ask({ id }).catch((error: unknown) => error);
      await ask();
      const having = await ask({ id }).catch((error: unknown) => error);
      expect(without).toMatchObject(refusal(code, message));
      expect(having).toMatchObject(refusal(code, message));
      expect((having as Error).message).toBe((without as Error).message);
    }
  });

  it("tells nobody but members anything, not even that something is there", async () => {
    await post();
    await reactor.permissions.grantPermission(
      ...([room.driveId, PEOPLE.stranger, "READ", ada.id] as const),
    );
    await expect(ask({ id: PEOPLE.stranger })).rejects.toMatchObject(
      refusal("NOT_A_MEMBER", /You aren't a member/),
    );
    const other = { id: `0x${"77".repeat(20)}` };
    const [there, not] = await Promise.all(
      [{}, { driveId: crypto.randomUUID() }].map((args) =>
        ask(other, args).catch((error: unknown) => error),
      ),
    );
    expect(there).toMatchObject(refusal("FORBIDDEN", /can't open this drive/));
    expect((not as Error).message).toBe((there as Error).message);
    await expect(
      reactor.run("mastheadRoom", { driveId: room.driveId }),
    ).rejects.toMatchObject(refusal("UNAUTHENTICATED", /Sign in/));
  });

  it("lets nobody in any more once they are removed, also with a mark", async () => {
    const copy = await first(rae);
    await room.run("mastheadRemoveMember", { id: rae.id });
    await expect(next(copy, rae)).rejects.toMatchObject(
      refusal("FORBIDDEN", /can't open this drive/),
    );
    // The right to open the drive alone isn't enough.
    await reactor.permissions.grantPermission(
      ...([room.driveId, rae.id, "READ", ada.id] as const),
    );
    await expect(next(copy, rae)).rejects.toMatchObject(
      refusal("NOT_A_MEMBER", /You aren't a member/),
    );
  });

  it("never says in the middle of a change of a role that somebody is out", async () => {
    await ask(eli);
    const roles = ["AUTHOR", "ADMIN", "EDITOR", "AUTHOR", "EDITOR"];
    let isOver = false;
    const asking = Promise.all(
      Array.from({ length: 4 }, async () => {
        const seen: string[] = [];
        while (!isOver) {
          seen.push((await ask(eli)).me.role);
          // Here, a database answers without letting any timer go off.
          await new Promise((go) => setTimeout(go, 2));
        }
        return seen;
      }),
    );
    for (const role of roles) {
      await room.run("mastheadSetMemberRole", { id: eli.id, role });
      expect((await ask(eli)).me.role).toBe(role);
    }
    isOver = true;
    expect(new Set((await asking).flat()).size).toBeGreaterThan(1);
  });

  it("waits for the end if it looks right between two groups", async () => {
    const { api, driveId } = await createNewsroom({
      relationalDb: testDatabase,
    });
    const enter = () => api.run<RoomAnswer>("mastheadRoom", { driveId }, bo.id);
    await enter();
    // Something that the next question has to read.
    const run = (name: string, args: object) =>
      api.run(name, { driveId, ...args }, ada.id);
    await run("mastheadUpdateSettings", { tagline: "New" });
    let writes = 0;
    let asking: Promise<RoomAnswer> | undefined;
    api.beforeEveryWrite(async () => {
      if (writes++ !== 1) return;
      // Out of one group, and not in the other yet.
      asking = enter();
      asking.catch(() => undefined);
      await new Promise((go) => setTimeout(go, 100));
    });
    await run("mastheadSetMemberRole", { id: bo.id, role: "EDITOR" });
    api.beforeEveryWrite(() => undefined);
    expect((await asking)?.me.role).toBe("EDITOR");
  });

  it("knows who is in no group after a change of a role broke off", async () => {
    const { api, driveId } = await createNewsroom({
      relationalDb: testDatabase,
    });
    const enter = () => api.run<RoomAnswer>("mastheadRoom", { driveId }, bo.id);
    expect((await enter()).me.role).toBe("AUTHOR");
    vi.spyOn(console, "error").mockImplementation(() => {});
    // Out of one group, and not in the other. Nobody gets to the publication.
    let writes = 0;
    api.beforeEveryWrite(() => {
      if (writes++ > 0) throw new Error("the database is gone");
    });
    const role = { driveId, id: bo.id, role: "EDITOR" };
    await expect(
      api.run("mastheadSetMemberRole", role, ada.id),
    ).rejects.toMatchObject(refusal("INCOMPLETE", /try again/));
    api.beforeEveryWrite(() => undefined);
    // As every other call says.
    await expect(enter()).rejects.toMatchObject(
      refusal("NOT_A_MEMBER", /ask/i),
    );
    await api.run("mastheadSetMemberRole", role, ada.id);
    expect((await enter()).me.role).toBe("EDITOR");
  });

  it("gives everything again for a mark that it doesn't know", async () => {
    const postId = await post();
    const { mark } = await ask();
    const [epoch, version, from, around] = mark.split(".");
    for (const since of [
      ...["", "x", "0.0.0", `${"0".repeat(8)}.${version}.${from}.${around}`],
      `${epoch}.${Number(version) + 1000}.${from}.${around}`,
      "'; drop table room; --",
    ]) {
      const answer = await ask(ada, { since });
      expect(answer.isAll).toBe(true);
      expect(answer.posts.map(({ id }) => id)).toEqual([postId]);
      expect(answer.publication).not.toBeNull();
      expect(answer.around).not.toBeNull();
    }
  });

  it("holds somebody's own change with the very next question", async () => {
    const posts = await Promise.all(["A", "B", "C", "D"].map((t) => post(t)));
    await ask();
    await Promise.all(
      posts.map(async (postId, index) => {
        const who = [ada, eli, bo, ada][index];
        let copy = await first(who);
        for (let round = 0; round < 6; round++) {
          const body = `Round ${round}`;
          const { revision } = await reactor.act(postId, who.id, [
            edit(who, { body }),
          ]);
          copy = await next(copy, who);
          const now = copy.posts.get(postId)!;
          expect(now.state.body).toBe(body);
          expect(now.revision).toBeGreaterThanOrEqual(revision);
        }
      }),
    );
  });

  it("gives a new post at once, and a deleted one as gone", async () => {
    let copy = await first();
    const postId = await post();
    copy = await next(copy);
    expect(copy.posts.has(postId)).toBe(true);
    // Only whoever runs the Switchboard can do that, past Masthead.
    const { write } = switchboard().client;
    await (
      await write.deleteDocument(postId)
    ).readable;
    afterChange(postId);
    const answer = await ask(ada, { since: copy.mark });
    expect(answer.gone).toEqual([postId]);
    expect(withAnswer(copy, answer).posts.has(postId)).toBe(false);
    expect((await ask()).posts).toEqual([]);
  });

  it("goes on after a failure with nothing lost", async () => {
    const postId = await post();
    const copy = await first();
    await reactor.send(postId, bo.id, [comment(bo)]);
    const { read } = switchboard().client;
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(read, "getMany").mockRejectedValueOnce(new Error("gone"));
    await expect(next(copy)).rejects.toMatchObject(
      refusal("INTERNAL_SERVER_ERROR", /Try again/),
    );
    const { posts } = await next(copy);
    expect(posts.get(postId)?.state.comments).toHaveLength(1);
  });

  it("never holds a change without those that came before it", async () => {
    const postId = await post();
    const copy = await first();
    await reactor.send(postId, bo.id, [comment(bo)]);
    const { read } = switchboard().client;
    const getMany = read.getMany.bind(read);
    let isFirst = true;
    vi.spyOn(read, "getMany").mockImplementation(async (ids, ...rest) => {
      if (isFirst && ids.includes(postId)) {
        isFirst = false;
        // While the post is being read, and after the publication wasn't.
        await room.run("mastheadUpdateSettings", { tagline: "Before" });
        await reactor.send(postId, bo.id, [edit(bo, { title: "After" })]);
      }
      return getMany(ids, ...rest);
    });
    const now = await next(copy);
    expect(isFirst).toBe(false);
    expect(now.posts.get(postId)?.state.title).toBe("After");
    expect(now.publication.state.tagline).toBe("Before");
  });

  it("never holds half of what changes together", async () => {
    const [one, two] = [await post("One"), await post("Two")];
    let copy = await first();
    // A change of before, which belongs in the next answer.
    await reactor.send(one, bo.id, [comment(bo)]);
    let isHalf = false;
    await together(room.driveId, [one, two], async () => {
      await reactor.send(one, bo.id, [edit(bo, { title: "Both" })]);
      const middle = await next(copy);
      isHalf = [one, two].some(
        (id) => middle.posts.get(id)?.state.title === "Both",
      );
      expect(middle.posts.get(one)?.state.comments).toHaveLength(1);
      copy = middle;
      await reactor.send(two, bo.id, [edit(bo, { title: "Both" })]);
    });
    expect(isHalf).toBe(false);
    copy = await next(copy);
    expect([...copy.posts.values()].map(({ state }) => state.title)).toEqual([
      ...["Both", "Both"],
    ]);
  });

  it("loads nobody else's documents, also while it begins", async () => {
    const own = await post();
    const mine = room;
    room = await reactor.newsroom();
    const foreign = await post("Not yours");
    room = mine;
    // Which posts there are is known, so it begins with reading its own.
    await ask();
    forgetRooms();
    const { read } = switchboard().client;
    const getMany = read.getMany.bind(read);
    const loaded = new Set<string>();
    let isFirst = true;
    vi.spyOn(read, "getMany").mockImplementation(async (ids, ...rest) => {
      for (const id of ids) loaded.add(id);
      if (isFirst && ids.includes(own)) {
        isFirst = false;
        // The index tells of every post on the Switchboard.
        for (const id of [foreign, "nobody-knows-it"]) heardOf(id, null);
        afterChange(foreign);
        await reactor.send(own, bo.id, [comment(bo)]);
      }
      return getMany(ids, ...rest);
    });
    const { posts } = await ask();
    expect(isFirst).toBe(false);
    expect(posts.map(({ id }) => id)).toEqual([own]);
    expect(posts[0].state.comments).toHaveLength(1);
    expect([...loaded]).not.toContain(foreign);
    expect([...loaded]).not.toContain("nobody-knows-it");
  });

  it("has the approved version, also if somebody asks before it is kept", async () => {
    const postId = await post();
    await reactor.send(postId, bo.id, [
      edit(bo, { title: "News", slug: slug(), body: "Bo wrote this." }),
      actions.submit({ by: bo, at }),
    ]);
    let copy = await first();
    const db = await postTables({ relationalDb: testDatabase });
    const insertInto = db.insertInto.bind(db);
    let isBetween = false;
    vi.spyOn(db, "insertInto").mockImplementation(((table: "approved") => {
      const query = insertInto(table);
      if ((table as string) !== "approved") return query;
      return {
        values: (row: Parameters<typeof query.values>[0]) => ({
          async execute() {
            isBetween = true;
            copy = await next(copy);
            return query.values(row).execute();
          },
        }),
      };
    }) as never);
    const { state } = await reactor.readPost(postId);
    await reactor.send(
      postId,
      eli.id,
      [await review(eli), edit(eli, { body: "Eli wrote this." })],
      {
        expectedRevision: state.global.contentRevision,
        seenReviews: state.global.reviews.length,
      },
    );
    expect(isBetween).toBe(true);
    copy = await next(copy);
    const kept = await reactor.run<ApprovedVersion>(
      "mastheadApproved",
      { postId },
      ada.id,
    );
    expect(kept.body).toBe("Bo wrote this.");
    expect(copy.posts.get(postId)?.approved).toEqual(kept);
  });

  it("shows what has become of images from other servers", async () => {
    const postId = await post();
    let state: OutsideImage["state"] = "COPYING";
    const url = "https://example.com/a.png";
    setOutsideImages(() => Promise.resolve([{ url, state, why: null }]));
    let copy = await first();
    const { revision, outside } = copy.posts.get(postId)!;
    expect(outside).toEqual([{ url, state: "COPYING", why: null }]);
    state = "COPIED";
    afterChange(postId);
    copy = await next(copy);
    expect(copy.posts.get(postId)).toMatchObject({
      revision,
      outside: [{ url, state: "COPIED" }],
    });
    // Looked at again, and the same: nobody has to draw it again.
    afterChange(postId);
    expect((await ask(ada, { since: copy.mark })).posts).toEqual([]);
  });
});

describe("what surrounds the publication", () => {
  it("asks nobody outside for the AI's models without a key", async () => {
    const outside = vi.spyOn(globalThis, "fetch");
    await ask();
    expect(outside).not.toHaveBeenCalled();
  });

  it("is there for everybody, and what is for admins only for them", async () => {
    vi.spyOn(reactor.permissions, "loadPermissionSnapshots");
    await reactor.permissions.grantPermission(
      ...([room.driveId, PEOPLE.stranger, "WRITE", ada.id] as const),
    );
    // An answer doesn't wait long for what surrounds it, so it is found first.
    await Promise.all([ask(ada), ask(bo)]);
    await allFound();
    const [mine, theirs] = [await ask(ada), await ask(bo)];
    expect(mine.around).toMatchObject({
      workflowsMissing: expect.stringMatching(
        /Workflows aren't running/,
      ) as string,
      workflowsNearby: false,
      driveAddress: `http://switchboard.example/d/${room.driveId}`,
      blogAddress: expect.stringMatching(
        /^https:\/\/switchboard\.example\/api\/@froid1911\/masthead\/blog\/the-daily/,
      ) as string,
      warning: expect.stringContaining(PEOPLE.stranger) as string,
      ai: { key: null, videosLostOnNewKey: expect.any(Number) as number },
    });
    expect(theirs.around).toMatchObject({
      warning: null,
      ai: {
        ...{ key: null, text: null, videosLostOnNewKey: null },
        missing: expect.stringMatching(/key/) as string,
      },
    });
  });

  it("doesn't warn of others' workflows where everybody belongs to the team", async () => {
    const graphqlManager = new EngineDouble().graphqlManager;
    const { api, driveId } = await createNewsroom({ graphqlManager });
    const enter = (who: string) =>
      api.run<RoomAnswer>("mastheadRoom", { driveId }, who);
    // What surrounds it is kept for 15 seconds, also from the Switchboard of
    // the other tests, and then looked up anew beside an answer. So it is found
    // here first, and no time passes: only the variable may change anything.
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    forgetFacts();
    await enter(ada.id);
    await allFound();
    const { around: without } = await enter(ada.id);
    expect(without!.workflowsNearby).toBe(true);
    // Only this very word vouches for it.
    for (const value of ["", "false", "1", "yes", "TRUE", " true"]) {
      vi.stubEnv("MASTHEAD_TEAM_ONLY", value);
      expect((await enter(ada.id)).around!.workflowsNearby).toBe(true);
    }
    const before = api.snapshot();
    vi.stubEnv("MASTHEAD_TEAM_ONLY", "true");
    for (const who of [ada.id, bo.id]) {
      expect((await enter(who)).around!.workflowsNearby).toBe(false);
    }
    // Nothing else changes, above all no right.
    expect((await enter(ada.id)).around).toEqual({
      ...without,
      workflowsNearby: false,
    });
    expect(api.snapshot()).toEqual(before);
    await expect(enter(PEOPLE.stranger)).rejects.toMatchObject(
      refusal("FORBIDDEN", /can't open/),
    );
    await expect(enter(PEOPLE.reader)).rejects.toMatchObject(
      refusal("NOT_A_MEMBER", /You aren't a member/),
    );
  });

  it("keeps settings of channels from those who don't manage them", async () => {
    const id = (await room.run("mastheadAddChannel", {
      moduleId: "substack",
      name: "Letter",
      address: "https://daily.substack.com",
    })) as string;
    const { actions: change } = (
      await import("../../../document-models/publication/index.js")
    ).Publication;
    const address = {
      key: "address",
      value: "https://daily.substack.com",
    };
    const settings = [address, { key: "somethingElse", value: "x" }];
    await (
      await switchboard().client.write.execute(room.publicationId, "main", [
        change.saveChannel({
          ...{ id, moduleId: "substack", name: "Letter", settings },
        }),
      ])
    ).readable;
    afterChange(room.publicationId);
    const seenBy = async (who: { id: string }) =>
      (await ask(who)).publication!.state.channels.find(
        (channel) => channel.id === id,
      )!.settings;
    await expect(seenBy(ada)).resolves.toEqual(settings);
    await expect(seenBy(eli)).resolves.toEqual([address]);
    await expect(seenBy(bo)).resolves.toEqual([address]);
  });
});

describe("posts that rest", () => {
  /** A publication whose posts were put away so many days ago, by its clock. */
  async function archived(...days: number[]) {
    const now = Date.now();
    const goTo = (ago: number) => {
      const then = now - ago * 86_400_000;
      vi.useFakeTimers({
        toFake: ["Date"],
        now: then,
        shouldAdvanceTime: true,
      });
    };
    const ids = new Map<number, string>();
    goTo(200);
    room = await reactor.newsroom();
    for (const ago of days.toSorted((one, other) => other - one)) {
      goTo(ago);
      const postId = await post(`${ago} days ago`);
      await reactor.send(postId, ada.id, [actions.archive({ by: ada, at })]);
      ids.set(ago, postId);
    }
    vi.useRealTimers();
    // As after a restart, with nothing in memory but what the table says.
    await ask();
    forgetRooms();
    return days.map((ago) => ids.get(ago)!);
  }
  afterEach(() => void vi.useRealTimers());
  const daysAgo = (days: number) =>
    new Date(Date.now() - days * 86_400_000).toISOString();
  const idsIn = ({ posts }: RoomAnswer) => posts.map(({ id }) => id).sort();

  it("are left out if that was long ago, until somebody asks for them", async () => {
    const [old, older, recent] = await archived(40, 100, 3);
    const open = await post("Open");
    const start = await ask();
    expect(idsIn(start)).toEqual([open, recent].sort());
    expect(Date.parse(start.from!)).toBeCloseTo(Date.parse(daysAgo(28)), -4);

    const more = await ask(ada, { since: start.mark, from: daysAgo(60) });
    expect(more.isAll).toBe(false);
    expect(idsIn(more)).toEqual([old]);
    expect(Date.parse(more.from!)).toBeCloseTo(Date.parse(daysAgo(60)), -4);
    // It stays so for this page, and for no other.
    const later = await ask(ada, { since: more.mark });
    expect(later).toMatchObject({ posts: [], from: more.from });
    expect(idsIn(await ask(eli))).toEqual([open, recent].sort());

    const rest = await ask(ada, { since: later.mark, from: daysAgo(3650) });
    expect(idsIn(rest)).toEqual([older]);
    expect(rest.from).toBeNull();
  });

  it("come back once something happens to them", async () => {
    const [old] = await archived(40);
    const { mark } = await ask();
    await reactor.send(old, bo.id, [comment(bo)]);
    expect(idsIn(await ask(ada, { since: mark }))).toEqual([old]);
    // Also after a restart right after the change, before anybody has looked.
    await reactor.send(old, ada.id, [actions.restore({ by: ada, at })]);
    forgetRooms();
    expect(idsIn(await ask())).toEqual([old]);
  });

  it("are read again after a crash right after a change of one", async () => {
    const [changed, other] = await archived(40, 41);
    const step = actions.restore({ by: ada, at });
    await reactor.send(changed, ada.id, [step]);
    // Nobody has asked since, so only the table can tell.
    forgetRooms();
    const answer = await ask();
    expect(idsIn(answer)).toEqual([changed]);
    expect(answer.posts[0].state.status).toBe("DRAFT");
    expect(answer.from).not.toBeNull();
    const all = await ask(ada, { since: answer.mark, from: daysAgo(100) });
    expect(idsIn(all)).toEqual([other]);
  });

  it("are read again after a crash, also if somebody looked at one during its change", async () => {
    const [old] = await archived(40);
    const start = await ask();
    const { write } = switchboard().client;
    const execute = write.execute.bind(write);
    vi.spyOn(write, "execute").mockImplementationOnce(async (...args) => {
      // Before it changes, and after everybody was told that it will.
      const more = await ask(eli, { since: start.mark, from: daysAgo(60) });
      expect(more.posts[0].state.status).toBe("ARCHIVED");
      return execute(...args);
    });
    await reactor.send(old, ada.id, [actions.restore({ by: ada, at })]);
    forgetRooms();
    const { posts } = await ask();
    expect(posts.map(({ id, state }) => [id, state.status])).toEqual([
      [old, "DRAFT"],
    ]);
  });

  it("hold up nobody else while somebody asks for them", async () => {
    const [old] = await archived(40);
    const open = await post("Open");
    const start = await ask();
    const { read } = switchboard().client;
    const getMany = read.getMany.bind(read);
    const { promise: held, resolve: go } = Promise.withResolvers<void>();
    vi.spyOn(read, "getMany").mockImplementation(async (ids, ...rest) => {
      if (ids.includes(old)) await held;
      return getMany(ids, ...rest);
    });
    const asking = ask(eli, { since: start.mark, from: daysAgo(60) });
    await new Promise((ready) => setTimeout(ready, 200));
    await reactor.send(open, bo.id, [comment(bo)]);
    const late = new Promise<string>((ready) =>
      setTimeout(() => ready("still waiting"), 5_000),
    );
    const answer = await Promise.race([ask(ada, { since: start.mark }), late]);
    go();
    expect(idsIn(answer as RoomAnswer)).toEqual([open]);
    // And whoever has asked gets it, with what has changed meanwhile.
    expect(idsIn(await asking)).toEqual([old, open].sort());
  });

  it("are as they are now, if one changes while somebody asks for it", async () => {
    const [old, older] = await archived(40, 50);
    const start = await ask();
    const { read } = switchboard().client;
    const getMany = read.getMany.bind(read);
    let isFirst = true;
    vi.spyOn(read, "getMany").mockImplementation(async (ids, ...rest) => {
      const found = await getMany(ids, ...rest);
      if (isFirst && ids.includes(old)) {
        isFirst = false;
        await reactor.send(old, bo.id, [comment(bo)]);
      }
      return found;
    });
    const more = await ask(ada, { since: start.mark, from: daysAgo(60) });
    expect(isFirst).toBe(false);
    expect(idsIn(more)).toEqual([old, older].sort());
    const changed = more.posts.find(({ id }) => id === old)!;
    expect(changed.state.comments).toHaveLength(1);
  });

  it("stay on a page after a restart, which gives everything again", async () => {
    const ids = await archived(40, 50);
    const start = await ask();
    const page = await ask(ada, { since: start.mark, from: daysAgo(60) });
    forgetRooms();
    const answer = await ask(ada, { since: page.mark });
    expect(answer.isAll).toBe(true);
    expect(idsIn(answer)).toEqual(ids.sort());
  });
});

describe("after a restart", () => {
  it("whose words they are is still known, also of what nobody has asked about", async () => {
    const postId = await post();
    await reactor.send(postId, bo.id, [edit(bo, { body: "One two" })]);
    const before = await ask();
    await reactor.act(postId, eli.id, [edit(eli, { body: "One two three" })]);
    await reactor.act(postId, bo.id, [comment(bo)]);
    forgetRooms();
    const [now] = (await ask()).posts;
    expect(before.posts[0].authors.body).toEqual([{ by: bo.id, length: 7 }]);
    expect(now.authors.body).toEqual([
      { by: bo.id, length: 8 },
      { by: eli.id, length: 5 },
    ]);
    expect(now.changedBy).toBe(eli.id);
  });

  it("looks at the history again if the names aren't those of this text", async () => {
    const postId = await post();
    await reactor.send(postId, bo.id, [edit(bo, { body: "One two" })]);
    const { authors } = (await first()).posts.get(postId)!;
    const db = await postTables({ relationalDb: testDatabase });
    // As if the text had been another one when the names were noted, a shorter
    // one and one just as long.
    for (const length of [3, 7]) {
      const body = [{ by: null, length }];
      await db
        .updateTable("room")
        .set({ authors: JSON.stringify({ ...authors, body }) })
        .where("post_id", "=", postId)
        .execute();
      for (const _ of ["at once", "and from then on"]) {
        forgetRooms();
        expect((await first()).posts.get(postId)!.authors).toEqual(authors);
      }
    }
    const { authors: kept } = await db
      .selectFrom("room")
      .select("authors")
      .where("post_id", "=", postId)
      .executeTakeFirstOrThrow();
    expect(JSON.parse(kept)).toEqual(authors);
  });

  it("names whoever wrote it, also if the reactor first gave the new revision with the old text", async () => {
    const postId = await post();
    await reactor.send(postId, bo.id, [edit(bo, { body: "One two" })]);
    let copy = await first();
    const { state } = copy.posts.get(postId)!;
    await reactor.send(postId, eli.id, [edit(eli, { body: "One ten" })]);
    const { read } = switchboard().client;
    const getMany = read.getMany.bind(read);
    const late = vi
      .spyOn(read, "getMany")
      .mockImplementation(async (...args) =>
        (await getMany(...args)).map((one) =>
          one.header.id === postId
            ? { ...one, state: { ...one.state, global: state } }
            : one,
        ),
      );
    afterChange(postId);
    copy = await next(copy);
    expect(copy.posts.get(postId)?.state.body).toBe("One two");
    late.mockRestore();
    const right = [
      { by: bo.id, length: 4 },
      { by: eli.id, length: 3 },
    ];
    afterChange(postId);
    const { posts } = await first();
    expect(posts.get(postId)?.state.body).toBe("One ten");
    expect(posts.get(postId)?.authors.body).toEqual(right);
    // Nor is the gap still there for whoever comes after a restart.
    forgetRooms();
    expect((await first()).posts.get(postId)?.authors.body).toEqual(right);
  });

  it("keeps a post that the reactor can't find for a moment", async () => {
    const postId = await post();
    let copy = await first();
    const { read } = switchboard().client;
    const getMany = read.getMany.bind(read);
    const gap = vi.spyOn(read, "getMany").mockImplementation((ids, ...rest) =>
      getMany(
        ids.filter((id) => id !== postId),
        ...rest,
      ),
    );
    afterChange(postId);
    copy = await next(copy);
    expect(copy.posts.has(postId)).toBe(true);
    // For somebody who comes only now, it is there as soon as it is found.
    forgetRooms();
    copy = await first();
    expect(copy.posts.has(postId)).toBe(false);
    gap.mockRestore();
    copy = await next(copy);
    expect(copy.posts.get(postId)?.state.title).toBe("Hello");
  });

  it("names nobody for words whose history can't be read, and shows the post", async () => {
    const postId = await post();
    await reactor.send(postId, bo.id, [edit(bo, { body: "One two" })]);
    await reactor.send(postId, eli.id, [edit(eli, { body: "One two three" })]);
    const { read } = switchboard().client;
    const getOperations = read.getOperations.bind(read);
    vi.spyOn(read, "getOperations").mockImplementation(async (...args) => {
      const page = await getOperations(...args);
      // The last one is something else than what it did.
      const results = page.results.map((row) =>
        JSON.stringify(row.action.input).includes("three")
          ? { ...row, action: { ...row.action, input: null } }
          : row,
      );
      return { ...page, results };
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const [shown] = (await ask()).posts;
    expect(shown.state.body).toBe("One two three");
    expect(shown.authors.body).toEqual([
      { by: bo.id, length: 8 },
      { by: null, length: 5 },
    ]);
  });

  it("shows all posts if the history of one can't be had, and tries again", async () => {
    const [one, two] = [await post("One"), await post("Two")];
    const db = await postTables({ relationalDb: testDatabase });
    // As for posts from before there was a table.
    await db
      .updateTable("room")
      .set({ revision: -1 })
      .where("post_id", "in", [one, two])
      .execute();
    const { read } = switchboard().client;
    const getOperations = read.getOperations.bind(read);
    const spy = vi.spyOn(read, "getOperations");
    spy.mockImplementation((id, ...rest) =>
      id === one
        ? Promise.reject(new Error("it can't be read"))
        : getOperations(id, ...rest),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    let copy = await first();
    const titleOf = (id: string) => copy.posts.get(id)?.authors.title ?? [];
    expect([...copy.posts.keys()].sort()).toEqual([one, two].sort());
    expect(titleOf(one).filter(({ by }) => by !== null)).toEqual([]);
    expect(copy.posts.get(one)?.changedBy).toBeNull();
    expect(titleOf(two)).toEqual([{ by: bo.id, length: 3 }]);

    // That isn't kept as if it were so.
    spy.mockRestore();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 60_000 });
    copy = await next(copy);
    vi.useRealTimers();
    expect(titleOf(one)).toEqual([{ by: bo.id, length: 3 }]);
    expect(copy.posts.get(one)?.changedBy).toBe(bo.id);
  });

  it("finds posts from before there was a table", async () => {
    const postId = await post();
    const db = await postTables({ relationalDb: testDatabase });
    const { publicationId } = room;
    for (const table of ["room", "room_filled"] as const) {
      await db
        .deleteFrom(table)
        .where("publication_id", "=", publicationId)
        .execute();
    }
    forgetRooms();
    const [found] = (await ask()).posts;
    expect(found).toMatchObject({ id: postId, changedBy: bo.id });
    expect(found.authors.title).toEqual([{ by: bo.id, length: 5 }]);
  });

  it("shows nothing of a post whose creation broke off", async () => {
    const { write } = switchboard().client;
    vi.spyOn(write, "addRelationship").mockRejectedValueOnce(new Error("off"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(post()).rejects.toThrow();
    forgetRooms();
    expect((await ask()).posts).toEqual([]);
  });
});

describe("mastheadLookAt", () => {
  const look = (who: { id: string }, args: object) =>
    reactor.run<boolean>(
      "mastheadLookAt",
      { driveId: room.driveId, ...args },
      who.id,
    );
  afterEach(() => void vi.useRealTimers());

  it("tells the others who has a post open, and whether they write", async () => {
    const postId = await post();
    await look(eli, { postId, page: "a", isWriting: true });
    await look(eli, { postId, page: "b" });
    const seen = { postId, personId: eli.id };
    expect((await ask(bo)).here).toEqual([{ ...seen, isWriting: true }]);
    expect((await ask(eli)).here).toEqual([]);
    await look(eli, { postId: null, page: "a" });
    expect((await ask(bo)).here).toEqual([{ ...seen, isWriting: false }]);
    // It changes nothing in the publication, and no mark.
    const { mark } = await ask(bo);
    await look(eli, { postId: null, page: "b" });
    expect(await ask(bo, { since: mark })).toMatchObject({ mark, here: [] });
  });

  it("forgets it after half a minute", async () => {
    const postId = await post();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    await look(eli, { postId });
    vi.setSystemTime(Date.now() + 29_000);
    expect((await ask(bo)).here).toHaveLength(1);
    vi.setSystemTime(Date.now() + 2_000);
    expect((await ask(bo)).here).toEqual([]);
  });

  it("is for members, and for posts of their publication", async () => {
    const postId = await post();
    await expect(
      look({ id: PEOPLE.stranger }, { postId }),
    ).rejects.toMatchObject(refusal("FORBIDDEN", /can't open/));
    const elsewhere = await reactor.newsroom();
    await expect(
      look(eli, { driveId: elsewhere.driveId, postId }),
    ).rejects.toMatchObject(refusal("POST_NOT_FOUND", /isn't here/));
    await look(rae, { postId });
    await room.run("mastheadRemoveMember", { id: rae.id });
    expect((await ask(bo)).here).toEqual([]);
  });
});

it("begins another reading for what changes the moment one ends", async () => {
  const postId = await post();
  let copy = await first();
  for (let round = 0; round < 20; round++) {
    // Several who ask, while the changes come at any moment of a reading.
    const change = reactor.act(postId, bo.id, [comment(bo)]);
    const asking = Array.from({ length: 5 }, () => ask());
    const { revision } = await change;
    copy = await next(copy);
    expect(copy.posts.get(postId)!.revision).toBeGreaterThanOrEqual(revision);
    await Promise.all(asking);
  }
});

it("begins before a trade or after it, and never in the middle", async () => {
  const { api, driveId } = await createNewsroom({ relationalDb: testDatabase });
  const run = <T>(name: string, args: object) =>
    api.run<T>(name, args as Record<string, unknown>, ada.id);
  const pair: string[] = [];
  for (const days of [1, 2]) {
    const { postId } = await run<{ postId: string }>("mastheadCreatePost", {
      ...{ driveId, origin: crypto.randomUUID(), title: "News" },
      status: "DRAFT",
    });
    const slotAt = new Date(Date.now() + days * 86_400_000).toISOString();
    await run("mastheadSchedule", { postId, slotAt });
    pair.push(postId);
  }
  const [postA, postB] = pair;
  const at = new Date().toISOString();
  for (let ticks = 0; ticks < 12; ticks++) {
    forgetRooms();
    // Two writes, and between them the posts have different titles.
    const title = `Both ${ticks}`;
    const change = (id: string) =>
      api.write(id, actions.editContent({ title, by: ada, at }));
    const changing = together(driveId, pair, async () => {
      await change(postA);
      await new Promise((go) => setTimeout(go, 100));
      await change(postB);
    });
    for (let tick = 0; tick < ticks; tick++) await Promise.resolve();
    const room = await roomFor(driveId as DriveId);
    const titles = pair.map((id) => room.post(id)?.state.title);
    expect([ticks, new Set(titles).size]).toEqual([ticks, 1]);
    await changing;
    for (const id of pair) afterChange(id);
  }
});

it("isn't content with a reading that is just over", async () => {
  const [one, two] = [await post("One"), await post("Two")];
  await ask();
  const copy = await roomFor(room.driveId);
  // Past the API, so that nobody has told it yet.
  const { signer } = await reactor.person(bo.id);
  const [written] = await signed(signer, two, [
    ...(await reactor.made(two, [edit(bo, { title: "Later" })])),
  ]);
  const { write } = switchboard().client;
  await (
    await write.execute(two, "main", [written])
  ).readable;
  afterChange(one);
  await copy.catchUp();
  // At the very moment when that reading ends.
  afterChange(two);
  await copy.catchUp();
  expect(copy.post(two)?.state.title).toBe("Later");
});

it("waits for nobody who holds the publication", async () => {
  const postId = await post();
  const copy = await first();
  await reactor.send(postId, bo.id, [comment(bo)]);
  let finish = () => {};
  const over = withLock(
    publicationLock(room.driveId),
    () => new Promise<void>((go) => (finish = go)),
  );
  expect((await next(copy)).posts.get(postId)?.state.comments).toHaveLength(1);
  finish();
  await over;
});
