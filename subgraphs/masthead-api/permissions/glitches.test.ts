/**
 * The last look at a post, while one of its many reads goes wrong for a moment:
 * it finds nothing, it fails, or it answers as things were a while ago. An
 * honest post must not get a final no for that, and a forged one never a yes.
 */
import { createAction, type Operation } from "document-model";
import { AsyncLocalStorage } from "node:async_hooks";
import { Post } from "../../../document-models/post/index.js";
import { PEOPLE } from "../testing.js";
import {
  createTestReactor,
  ENFORCES,
  dated,
  type Newsroom,
  type TestReactor,
} from "../testing-reactor.js";
import { checkHistory } from "./audit.js";
import { switchboard } from "./switchboard.js";

vi.setConfig({ testTimeout: 600_000 });

const { actions } = Post;
const ada = { id: PEOPLE.author };
const eli = { id: PEOPLE.editor };
/** Replaced by `dated`. */
const at = "2026-01-01T00:00:00.000Z";

let reactor: TestReactor;
beforeAll(async () => {
  reactor = await createTestReactor();
});
afterAll(() => reactor.stop());
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

type Read = (...args: unknown[]) => Promise<unknown>;
/** Every way to read, with what it says if there is nothing. */
const READS: [part: () => object, name: string, nothing: () => unknown][] = [
  [() => switchboard().client.read, "getMany", () => []],
  [() => switchboard().client.read, "find", () => ({ results: [] })],
  [() => switchboard().client.read, "getOperations", () => ({ results: [] })],
  [() => switchboard().view, "get", () => missing()],
  [() => switchboard().client.write, "isDocumentIdTaken", () => false],
  [() => switchboard().relations, "getIncoming", () => ({ results: [] })],
  [() => switchboard().permissions, "getUserDocuments", () => []],
  [() => switchboard().permissions, "getDocumentPermissions", () => []],
  [
    () => switchboard().permissions,
    "getDocumentProtection",
    () => ({ protected: false, ownerAddress: null }),
  ],
  [() => switchboard().permissions, "loadPermissionSnapshots", () => new Map()],
];
const missing = () => {
  throw new Error("Document not found");
};

type Answer = (key: string, nothing: () => unknown) => unknown;
/** Set while a read runs: what the reactor itself reads for it isn't ours. */
const inside = new AsyncLocalStorage<boolean>();

/** Has the nth read answer something else, and counts them all. */
async function during<T>(
  task: () => Promise<T>,
  {
    at: nth = 0,
    answer,
    heard,
  }: {
    at?: number;
    answer?: Answer;
    heard?: (key: string, result: unknown) => void;
  },
) {
  let count = 0;
  const spies = READS.map(([part, name, nothing]) => {
    const of = part() as Record<string, Read>;
    const original = of[name].bind(of);
    return vi.spyOn(of, name).mockImplementation(async (...args) => {
      if (inside.getStore()) return original(...args);
      const key = JSON.stringify([name, args]);
      if (++count === nth && answer) return answer(key, nothing);
      const result = await inside.run(true, () => original(...args));
      heard?.(key, result);
      return result;
    });
  });
  try {
    return { result: await task(), count };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

/** What each read said, for later. Rights are live objects, so a copy. */
async function remember(task: () => Promise<unknown>) {
  const kept = new Map<string, unknown>();
  await during(task, {
    heard: (key, result) =>
      kept.has(key) || kept.set(key, structuredClone(plain(result))),
  });
  return kept;
}
/** A snapshot of rights is a class, and is made again from its fields. */
const plain = (result: unknown) =>
  result instanceof Map
    ? new Map(
        [...(result as Map<string, object>)].map(([id, one]) => {
          const { isProtected, ownerAddress, grants, operationGrants } =
            one as Record<string, unknown>;
          return [id, { isProtected, ownerAddress, grants, operationGrants }];
        }),
      )
    : result;

/** After everything that made the publication and the post. */
const soon = (seconds: number) => Date.now() + seconds * 1000;

async function newPost(room: Newsroom) {
  const postId = await room.post(ada.id);
  await reactor.play(
    postId,
    dated(actions.editContent({ title: "News", by: ada, at }), soon(5)),
  );
  return postId;
}

/** Runs the check with each read going wrong in turn, in all three ways. */
async function eachWay(
  check: () => ReturnType<typeof checkHistory>,
  before: Map<string, unknown>,
) {
  const answers: [string, Answer][] = [
    ["finds nothing", (_, nothing) => nothing()],
    [
      "fails",
      () => {
        throw new Error("the database is gone");
      },
    ],
    [
      "is late",
      // What nobody had asked then wasn't there either.
      (key, nothing) => (before.has(key) ? before.get(key) : nothing()),
    ],
  ];
  const { count: all } = await during(check, {});
  // The second look reads the same, and is compared with the first.
  const count = Math.ceil(all / 2);
  const outcomes: { what: string; result: object }[] = [];
  for (const [way, answer] of answers) {
    for (let nth = 1; nth <= count; nth++) {
      let asked = "";
      const { result } = await during(check, {
        at: nth,
        answer: (key, nothing) => {
          asked = key.slice(0, 60);
          return answer(key, nothing);
        },
      });
      outcomes.push({ what: `${nth} ${asked} ${way}`, result });
    }
  }
  return outcomes;
}

it("never gives an honest post a final no", async () => {
  const room = await reactor.newsroom();
  const postId = await newPost(room);
  const check = () => checkHistory(postId, room.publicationId);
  const before = await remember(check);
  await reactor.play(
    postId,
    dated(actions.editContent({ body: "Text", by: eli, at }), soon(9)),
  );
  await room.run("mastheadUpdateSettings", { tagline: "New" });
  await expect(check()).resolves.toEqual({ ok: true });
  const outcomes = await eachWay(check, before);
  expect(outcomes.length).toBeGreaterThan(3 * 16);
  expect(outcomes.filter(({ result }) => "reason" in result)).toEqual([]);
  // It does say so if something can't be read.
  expect(outcomes.some(({ result }) => "later" in result)).toBe(true);
  await expect(check()).resolves.toEqual({ ok: true });
});

describe("never gives a yes", () => {
  const forgeries: [
    string,
    (room: Newsroom, postId: string) => Promise<unknown>,
  ][] = [
    [
      "a post with something put in before the rest",
      (_, postId) =>
        reactor.play(
          postId,
          dated(actions.editContent({ title: "Early", by: eli, at }), soon(2)),
        ),
    ],
    [
      "a post whose publication's drive is open",
      ({ driveId }) =>
        reactor.permissions.setDocumentProtection(driveId, false),
    ],
    [
      "a post that somebody was given",
      (_, postId) =>
        reactor.permissions.setDocumentOwner(postId, PEOPLE.stranger),
    ],
    [
      "a post that hangs under another drive, too",
      async (_, postId) => {
        const other = await reactor.addDrive(PEOPLE.stranger);
        const { write } = reactor.client;
        await (
          await write.addRelationship(other, postId, "child")
        ).readable;
      },
    ],
    [
      "a post that was deleted",
      async (_, postId) =>
        (await reactor.client.write.deleteDocument(postId)).readable,
    ],
  ];

  it.each(forgeries)("to %s", async (_, forge) => {
    const room = await reactor.newsroom();
    const postId = await newPost(room);
    const check = () => checkHistory(postId, room.publicationId);
    const before = await remember(check);
    await expect(check()).resolves.toEqual({ ok: true });
    await forge(room, postId);
    const final = await check();
    expect(final).toMatchObject({ reason: expect.any(String) as string });
    const outcomes = await eachWay(check, before);
    expect(
      outcomes.filter(({ result }) => (result as { ok: boolean }).ok),
    ).toEqual([]);
  });
});

// Without enforcement, what the writes go by still tells.
it.runIf(ENFORCES)(
  "isn't a final no while a deleted drive above the post can't be looked up",
  async () => {
    const room = await reactor.newsroom();
    const postId = await newPost(room);
    const { write } = reactor.client;
    const above = await reactor.addDrive(PEOPLE.stranger);
    await (
      await write.addRelationship(above, postId, "child")
    ).readable;
    // Past the client, which would take the link back first.
    const deletion = createAction(
      "DELETE_DOCUMENT",
      { documentId: above },
      undefined,
      undefined,
      "document",
    );
    await (
      await write.execute(above, "main", [deletion])
    ).readable;
    const check = () => checkHistory(postId, room.publicationId);
    await expect(check()).resolves.toEqual({ ok: true });
    const { view } = switchboard();
    const get = view.get.bind(view);
    // Not only once: for as long as this takes.
    vi.spyOn(view, "get").mockImplementation((id, ...rest) =>
      id === above
        ? Promise.reject(new Error("the database is gone"))
        : get(id, ...rest),
    );
    await expect(check()).resolves.toMatchObject({
      ok: false,
      later: expect.any(String) as string,
    });
  },
);

describe("a log that isn't the one that the post was shown with", () => {
  /** One scope of the post's log answers like this, in both looks. */
  const answers = (
    postId: string,
    scope: string,
    answer: (rows: Operation[]) => Operation[],
  ) => {
    const { read } = switchboard().client;
    const original = read.getOperations.bind(read);
    return vi
      .spyOn(read, "getOperations")
      .mockImplementation(async (id, view, ...rest) => {
        const found = await original(id, view, ...rest);
        const isIt = id === postId && view?.scopes?.join() === scope;
        return isIt ? { ...found, results: answer(found.results) } : found;
      });
  };

  it.each([
    ["global", "empty", () => []],
    ["global", "as it was before", (rows: Operation[]) => rows.slice(0, -1)],
    ["auth", "empty", () => []],
  ])("says nothing either way: %s, %s", async (scope, _, answer) => {
    // Without a policy it is empty anyway.
    if (!ENFORCES && scope === "auth") return;
    const room = await reactor.newsroom();
    const postId = await newPost(room);
    const check = () => checkHistory(postId, room.publicationId);
    const spy = answers(postId, scope, answer);
    await expect(check()).resolves.toMatchObject({
      later: expect.any(String) as string,
    });
    spy.mockRestore();
    await expect(check()).resolves.toEqual({ ok: true });
    // Something that was put in before the rest is no yes then, either.
    await reactor.play(
      postId,
      dated(actions.editContent({ title: "Early", by: eli, at }), soon(2)),
    );
    const again = answers(postId, scope, answer);
    await expect(check()).resolves.toMatchObject({ ok: false });
    again.mockRestore();
  });

  it("is none if the post was forged between both looks", async () => {
    const room = await reactor.newsroom();
    const postId = await newPost(room);
    const { read } = switchboard().client;
    const original = read.getMany.bind(read);
    let looks = 0;
    vi.spyOn(read, "getMany").mockImplementation(async (ids, ...rest) => {
      if (ids.includes(postId) && ++looks === 2) {
        await reactor.play(
          postId,
          dated(actions.editContent({ title: "Early", by: eli, at }), soon(2)),
        );
      }
      return original(ids, ...rest);
    });
    await expect(
      checkHistory(postId, room.publicationId),
    ).resolves.toMatchObject({ later: expect.any(String) as string });
    expect(looks).toBeGreaterThan(1);
  });
});

it("isn't a final no while the index still has a link that was taken away", async () => {
  const room = await reactor.newsroom();
  const postId = await newPost(room);
  const { write } = reactor.client;
  const other = await reactor.addDrive(PEOPLE.stranger);
  await (
    await write.addRelationship(other, postId, "child")
  ).readable;
  const check = () => checkHistory(postId, room.publicationId);
  // It really hangs there, too.
  await expect(check()).resolves.toMatchObject({
    reason: expect.stringMatching(/doesn't belong here alone/) as string,
  });
  const { relations } = switchboard();
  const getIncoming = relations.getIncoming.bind(relations);
  const old = await getIncoming(postId, ["child"], { cursor: "0", limit: 100 });
  await (
    await write.removeRelationship(other, postId, "child")
  ).readable;
  const spy = vi
    .spyOn(relations, "getIncoming")
    .mockImplementation((id, ...rest) =>
      id === postId ? Promise.resolve(old) : getIncoming(id, ...rest),
    );
  await expect(check()).resolves.toMatchObject({
    later: expect.any(String) as string,
  });
  spy.mockRestore();
  await expect(check()).resolves.toEqual({ ok: true });
});

it("isn't a final no while the index doesn't know the post's place", async () => {
  const room = await reactor.newsroom();
  const postId = await newPost(room);
  const { relations } = switchboard();
  const getIncoming = relations.getIncoming.bind(relations);
  const spy = vi
    .spyOn(relations, "getIncoming")
    .mockImplementation(async (id, ...rest) => {
      const found = await getIncoming(id, ...rest);
      return id === postId ? { ...found, results: [] } : found;
    });
  const check = () => checkHistory(postId, room.publicationId);
  await expect(check()).resolves.toMatchObject({
    later: expect.any(String) as string,
  });
  spy.mockRestore();
  // Once it was really taken away, that is final.
  const { write } = reactor.client;
  await (
    await write.removeRelationship(room.driveId, postId, "child")
  ).readable;
  await expect(check()).resolves.toMatchObject({
    reason: expect.stringMatching(/doesn't belong here/) as string,
  });
});
