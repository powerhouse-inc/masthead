/**
 * A new version of the package, on a Switchboard with documents from the one
 * before. The policies and the model of posts here are made up: the earlier
 * policies allow a little less and have another order, and version 2 of a post
 * has a field more.
 */
import { PGlite } from "@electric-sql/pglite";
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import {
  applyAuthAction,
  groupDocumentType,
  removeGrant,
  setGrant,
  upgradeDocumentAction,
  type Action,
  type DocumentModelModule,
  type Grant,
  type PHDocument,
  type UpgradeManifest,
} from "document-model";
import type { MockInstance } from "vitest";
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import { lockedDrive } from "../engine/drive.js";
import { start } from "../start.js";
import { createTestApi, PEOPLE } from "../testing.js";
import { Permissions } from "../testing-permissions.js";
import {
  attempt,
  createTestReactor,
  dated,
  newSigner,
  SWITCHBOARD_WALLET,
  type Step,
  type TestReactor,
} from "../testing-reactor.js";
import { checkHistory } from "./audit.js";
import { findPublication } from "./find.js";
import {
  grantsFrom,
  policiesOf,
  POLICIES,
  postPolicy,
  type Policy,
  type PolicyFor,
} from "./policy.js";

// Each test starts two Switchboards, one after the other.
vi.setConfig({ testTimeout: 60_000 });

const { admin: ada, author: bo, editor: eli, stranger: sam } = PEOPLE;
const POST = "masthead/post";
const PUBLICATION = "masthead/publication";

// ── the version before, and the next one ──────────────────────────────────

const TODAY = { ...POLICIES };

/** The policy as it could have been once: with less, more, and in disorder. */
const older =
  (today: PolicyFor, missing: string): PolicyFor =>
  (key, groups) => {
    const { version, grants } = today(key, groups);
    const [server, ...others] = grants;
    const { capability } = server;
    if (capability.can !== "execute") throw new Error("No operations");
    const operation = (capability.operation as string[]).filter(
      (one) => one !== missing,
    );
    expect(operation).not.toEqual(capability.operation);
    return {
      version,
      grants: [
        ...others.toReversed().filter(({ id }) => id !== "authors-discuss"),
        { ...server, id: "gone", capability: { can: "read", scope: "x" } },
        { ...server, capability: { ...capability, operation } },
      ],
    };
  };

const EARLIER: Record<string, PolicyFor> = {
  [POST]: older(TODAY[POST][0], "TAKE_OFF_BLOG"),
  [PUBLICATION]: older(TODAY[PUBLICATION][0], "REMOVE_CHANNEL"),
  [groupDocumentType]: older(TODAY[groupDocumentType][0], "SET_GROUP_NAME"),
  [driveDocumentType]: older(TODAY[driveDocumentType][0], "SET_DRIVE_ICON"),
};
const before = () => {
  for (const type of Object.keys(TODAY)) POLICIES[type] = [EARLIER[type]];
};
const updated = () => {
  for (const [type, [today]] of Object.entries(TODAY)) {
    POLICIES[type] = [today, EARLIER[type]];
  }
};
afterEach(() => void Object.assign(POLICIES, TODAY));

it("gives whatever is new today's policy, also if that is another function", async () => {
  updated();
  for (const type of Object.keys(TODAY)) {
    // The functions of before stay as they are, behind the new one.
    POLICIES[type] = [EARLIER[type], TODAY[type][0]];
  }
  vi.spyOn(console, "error").mockImplementation(() => {});
  const reactor = await createTestReactor();
  const { driveId } = await reactor.create(ada);
  const { postId } = await reactor.run<{ postId: string }>(
    "mastheadCreatePost",
    { driveId, origin: crypto.randomUUID(), title: "Hello", status: "DRAFT" },
    ada,
  );
  for (const id of [driveId, postId, await lockedDrive()]) {
    const { state } = await reactor.client.read.get(id);
    // Only the made-up ones have it.
    expect(state.auth.grants.map((grant) => grant.id)).toContain("gone");
  }
  await reactor.stop();
});

const VERSION_2 = {
  models: [{ ...Post, version: 2 } as unknown as DocumentModelModule],
  upgradeManifests: [
    {
      documentType: POST,
      latestVersion: 2,
      supportedVersions: [1, 2],
      upgrades: {
        v2: {
          toVersion: 2,
          description: "Add a mood.",
          upgradeReducer: (document: PHDocument) => {
            const { state } = document as PHDocument & {
              state: { global: object };
            };
            const global = { ...state.global, mood: "calm" };
            return { ...document, state: { ...state, global } };
          },
        },
      },
    } as unknown as UpgradeManifest<readonly number[]>,
  ],
};

// ── a newsroom that lives through the update ──────────────────────────────

let log: MockInstance<typeof console.error>;
beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
/** What Masthead has logged. The reactor does so, too, when it denies something. */
const logged = () =>
  log.mock.calls
    .map(([line]) => String(line))
    .filter((line) => line.includes("[masthead]"));
const running: TestReactor[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const reactor of running.splice(0)) await reactor.stop();
});

const at = "2026-01-01T00:00:00.000Z";
const rules = {
  requiredApprovals: 1,
  allowSelfApproval: false,
  reviewers: [ada, eli],
};
const { actions } = Post;
/** The step, dated when it is played. */
const now =
  (step: Step): Step =>
  (post) =>
    dated(typeof step === "function" ? step(post) : step, Date.now());
const comment = (id: string, by = eli) =>
  now(actions.addComment({ id, text: "Hm", by: { id: by }, at }));
const APPROVED: Step[] = [
  now(
    actions.setDestinations({
      destinations: [
        { channelId: "x", role: "POST", text: "Hello", delayMinutes: 0 },
      ],
      by: { id: bo },
      at,
    }),
  ),
  now(actions.submit({ by: { id: bo }, at })),
  now((post) =>
    actions.review({
      id: "review",
      verdict: "APPROVE",
      comment: null,
      contentHash: fingerprint(post),
      rules,
      by: { id: eli },
      at,
    }),
  ),
];

/** Bo's approved post, made with the package before the update. */
async function furnished() {
  before();
  const same = {
    database: new PGlite(),
    permissions: new Permissions(),
    server: await newSigner(SWITCHBOARD_WALLET, "switchboard"),
  };
  const old = await createTestReactor(same);
  const room = await old.newsroom();
  const postId = await room.post(bo);
  await old.play(postId, ...APPROVED);
  await old.stop();

  updated();
  const reactor = await createTestReactor({ ...same, ...VERSION_2 });
  running.push(reactor);
  // The same room, on the Switchboard that runs now.
  const run = (name: string, args: object) =>
    reactor.run(name, { driveId: room.driveId, ...args }, ada);
  return { reactor, room: { ...room, run }, postId };
}
type Furnished = Awaited<ReturnType<typeof furnished>>;

const idsOf = ({ room, postId }: Furnished) => ({
  [postId]: POST,
  [room.publicationId]: PUBLICATION,
  [room.driveId]: driveDocumentType,
  [room.groups.admins]: groupDocumentType,
  [room.groups.editors]: groupDocumentType,
  [room.groups.authors]: groupDocumentType,
});

/** Whether each document has today's policy, by its type. */
async function whichAreUpdated(world: Furnished) {
  const { client, key } = world.reactor;
  const result: Record<string, boolean> = {};
  for (const [id, type] of Object.entries(idsOf(world))) {
    const { grants } = (await client.read.get(id)).state.auth;
    const groups = type === groupDocumentType ? undefined : world.room.groups;
    const [today] = policiesOf(type, key, groups);
    result[id] =
      JSON.stringify(sorted(grants)) === JSON.stringify(sorted(today.grants));
  }
  return result;
}
/** The database doesn't keep the order of keys, and that of grants counts. */
const sorted = (grants: Grant[]) =>
  grants.map((grant) =>
    JSON.stringify(grant, (_, value: unknown) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(
            Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1)),
          )
        : value,
    ),
  );

/** What the reactor lets the person read. */
const seenBy = async ({ client }: TestReactor, address: string, id: string) =>
  (await client.read.get(id, { subject: { address } })).state;

const PASSES = { ok: true };
const REFUSED = {
  ok: false,
  reason: expect.stringMatching(/history was changed .*new post/) as string,
};

describe("after an update of the package", () => {
  it("everything from before is found, and works as it did", async () => {
    const { reactor, room, postId } = await furnished();
    await expect(findPublication(room.driveId)).resolves.toMatchObject({
      header: { id: room.publicationId },
    });
    for (const person of [ada, eli, bo]) {
      await expect(
        reactor.run("mastheadMe", { driveId: room.driveId }, person),
      ).resolves.toMatchObject({ publicationId: room.publicationId });
      expect(await seenBy(reactor, person, postId)).toMatchObject({
        global: { status: "APPROVED" },
      });
    }
    await expect(checkHistory(postId, room.publicationId)).resolves.toEqual(
      PASSES,
    );
    await room.run("mastheadUpdateSettings", { tagline: "New" });
    // Also through the door.
    await reactor.act(postId, eli, [comment("0")]);
    await expect(checkHistory(postId, room.publicationId)).resolves.toEqual(
      PASSES,
    );
    // Its slug is still its own.
    const next = await reactor.create(sam);
    const publication = await findPublication(next.driveId);
    expect(publication?.state.global.slug).toBe("the-daily-2");
    expect(logged()).toEqual([]);
  });

  it("the start gives everything today's policy, once", async () => {
    const world = await furnished();
    const { reactor, room, postId } = world;
    const { key, permissions } = reactor;
    const author = await reactor.person(bo);
    const say = (id: string) =>
      author.attempt(postId, [
        (comment(id, bo) as (post: object) => Action)({}),
      ]);
    await expect(say("1")).resolves.toBe("denied");
    expect(new Set(Object.values(await whichAreUpdated(world)))).toEqual(
      new Set([false]),
    );

    await start();
    expect(new Set(Object.values(await whichAreUpdated(world)))).toEqual(
      new Set([true]),
    );
    await expect(checkHistory(postId, room.publicationId)).resolves.toEqual(
      PASSES,
    );
    await expect(say("2")).resolves.toBe("applied");
    await reactor.act(postId, bo, [comment("3", bo)]);
    await expect(checkHistory(postId, room.publicationId)).resolves.toEqual(
      PASSES,
    );
    // What the Switchboard may do now is for its key alone, here as well.
    for (const [id, operation] of [
      [postId, "TAKE_OFF_BLOG"],
      [room.publicationId, "REMOVE_CHANNEL"],
      [room.groups.admins, "SET_GROUP_NAME"],
      [room.driveId, "SET_DRIVE_ICON"],
    ]) {
      expect(permissions.operations.get(id)?.get(operation)).toEqual(
        new Set([key.toLowerCase()]),
      );
    }

    const rows = async () =>
      (
        await Promise.all(
          Object.keys(idsOf(world)).map((id) => reactor.operations(id, "auth")),
        )
      ).flat().length;
    const count = await rows();
    // From now on, no start has to look at every document again.
    const look = vi.spyOn(permissions, "getUserDocuments");
    await start();
    expect(look).not.toHaveBeenCalledWith(key.toLowerCase());
    expect(await rows()).toBe(count);
    expect(logged()).toEqual([]);
  });

  it("the start goes on where an earlier one stopped", async () => {
    const world = await furnished();
    const { reactor, room, postId } = world;
    const { write } = reactor.client;
    const execute = write.execute.bind(write);
    const counts: number[] = [];
    for (;;) {
      // Each start gets one document further, and then the process is gone.
      let left = 1;
      const spy = vi
        .spyOn(write, "execute")
        .mockImplementation((...args: Parameters<typeof execute>) =>
          left-- > 0
            ? execute(...args)
            : Promise.reject(new Error("the process is gone")),
        );
      await start();
      spy.mockRestore();
      const done = Object.values(await whichAreUpdated(world)).filter(Boolean);
      counts.push(done.length);
      await expect(checkHistory(postId, room.publicationId)).resolves.toEqual(
        PASSES,
      );
      if (done.length === 6 || counts.length > 20) break;
    }
    expect(counts.at(-1)).toBe(6);
    expect(counts.length).toBeGreaterThan(5);
    await expect(
      reactor.run("mastheadMe", { driveId: room.driveId }, ada),
    ).resolves.toMatchObject({ member: { role: "ADMIN" } });
  });

  it("a document that was given away is left alone", async () => {
    const world = await furnished();
    const { reactor, postId } = world;
    const { permissions } = reactor;
    await permissions.setDocumentOwner(postId, sam);
    await start();
    const { [postId]: post, ...others } = await whichAreUpdated(world);
    expect(post).toBe(false);
    expect(new Set(Object.values(others))).toEqual(new Set([true]));
    expect(permissions.operations.get(postId)?.has("TAKE_OFF_BLOG")).toBe(
      false,
    );
  });

  it("a post of the next version of its model passes, before and after the start", async () => {
    const { reactor, room, postId } = await furnished();
    const upgrade = async (id: string) =>
      (await reactor.client.write.upgradeDocument(id, 2)).readable;
    const check = (id = postId) => checkHistory(id, room.publicationId);
    await upgrade(postId);
    const { state } = await reactor.client.read.get(postId);
    expect(state).toMatchObject({
      document: { version: 2 },
      global: { mood: "calm", status: "APPROVED" },
    });
    await expect(check()).resolves.toEqual(PASSES);
    await start();
    await expect(check()).resolves.toEqual(PASSES);
    expect(await seenBy(reactor, bo, postId)).toMatchObject({
      global: { mood: "calm" },
    });
    expect(await seenBy(reactor, sam, postId)).not.toHaveProperty("global");
    await reactor.play(postId, comment("1"));
    await expect(check()).resolves.toEqual(PASSES);
  });

  it("one update after another changes nothing about that", async () => {
    const { reactor, room, postId } = await furnished();
    const check = () => checkHistory(postId, room.publicationId);
    await start();
    const next =
      (missing: string): PolicyFor =>
      (key, groups) => {
        const { version, grants } = TODAY[POST][0](key, groups);
        return { version, grants: grants.filter(({ id }) => id !== missing) };
      };
    const [today, earlier] = POLICIES[POST];
    const policies = [today, earlier];
    for (const missing of ["authors-discuss", "admins-write"]) {
      policies.unshift(next(missing));
      POLICIES[POST] = [...policies];
      await expect(check()).resolves.toEqual(PASSES);
      await start();
      const { grants } = (await reactor.client.read.get(postId)).state.auth;
      expect(grants.map(({ id }) => id)).not.toContain(missing);
      await expect(check()).resolves.toEqual(PASSES);
    }
    // Nobody may forget an earlier one.
    POLICIES[POST] = policies.filter((policy) => policy !== earlier);
    await expect(check()).resolves.toEqual(REFUSED);
  });

  it("a creation that broke off before it is finished", async () => {
    for (let step = 1; ; step += 4) {
      before();
      const api = createTestApi();
      await api.run("mastheadFeatures");
      const again = api.stopAt(step, true);
      const origin = "a-random-text-from-the-app";
      const isDone = await api.create(ada, { origin }).then(
        () => true,
        () => false,
      );
      again();
      if (isDone) break;
      updated();
      const { driveId } = await api.create(ada, { origin });
      await expect(
        api.run("mastheadMe", { driveId }, ada),
      ).resolves.toMatchObject({ member: { role: "ADMIN" } });
      expect(api.documents(groupDocumentType)).toHaveLength(3);
      expect(api.documents(PUBLICATION)).toHaveLength(1);
    }
  });

  it("a document counts by its type, though it hasn't every field yet", async () => {
    const { reactor, room, postId } = await furnished();
    // What the newest version says of a document that isn't upgraded yet.
    vi.spyOn(Post.utils, "isDocumentOfType").mockReturnValue(false);
    await expect(checkHistory(postId, room.publicationId)).resolves.toEqual(
      PASSES,
    );
    expect(reactor.key).toBeTruthy();
  });
});

describe("the update opens no way for", () => {
  let world: Furnished;
  beforeEach(async () => {
    world = await furnished();
    await start();
    await expect(check()).resolves.toEqual(PASSES);
  });
  const check = () => checkHistory(world.postId, world.room.publicationId);
  const send = (...sent: Action[]) =>
    attempt(world.reactor.client, world.postId, sent);

  const hole: Grant = {
    id: "hole",
    description: "",
    effect: "allow",
    principal: { address: sam },
    capability: { can: "execute" },
  };
  const upgrade = (input: object) =>
    upgradeDocumentAction({
      documentId: world.postId,
      model: POST,
      fromVersion: 1,
      toVersion: 2,
      ...input,
    });

  it("a policy that was opened and closed again", async () => {
    await expect(send(setGrant({ grant: hole }))).resolves.toBe("applied");
    await expect(check()).resolves.toEqual(REFUSED);
    await expect(send(removeGrant({ id: "hole" }))).resolves.toBe("applied");
    await expect(check()).resolves.toEqual(REFUSED);
  });

  it.each([true, false])(
    "a policy that was opened before it (closed again: %s)",
    async (isClosed) => {
      world = await furnished();
      await send(setGrant({ grant: hole }));
      if (isClosed) await send(removeGrant({ id: "hole" }));
      await start();
      expect((await whichAreUpdated(world))[world.postId]).toBe(isClosed);
      await expect(check()).resolves.toEqual(REFUSED);
    },
  );

  it("a grant of today's that was only set once more", async () => {
    const { key } = world.reactor;
    const [grant] = postPolicy(key, world.room.groups).grants;
    await expect(send(setGrant({ grant }))).resolves.toBe("applied");
    await expect(check()).resolves.toEqual(REFUSED);
  });

  it("the way back to an earlier policy, or half of one", async () => {
    const { key } = world.reactor;
    const [today, earlier] = [TODAY[POST][0], EARLIER[POST]].map((policy) =>
      policy(key, world.room.groups),
    );
    const back = grantsFrom(today, earlier);
    await expect(send(back[0])).resolves.toBe("applied");
    await expect(check()).resolves.toEqual(REFUSED);
    await expect(send(...back.slice(1))).resolves.toBe("applied");
    await expect(check()).resolves.toEqual(REFUSED);
    await expect(send(...grantsFrom(earlier, today))).resolves.toBe("applied");
    await expect(check()).resolves.toEqual(REFUSED);
  });

  it("a new first state that comes along with an upgrade", async () => {
    const { state } = await world.reactor.readPost(world.postId);
    const forged = { ...state, global: { ...state.global, title: "Mine" } };
    await expect(send(upgrade({ initialState: forged }))).resolves.toBe(
      "applied",
    );
    await expect(check()).resolves.toEqual(REFUSED);
  });

  it("anything else that hangs on an upgrade", async () => {
    await expect(send(upgrade({ note: "x" }))).resolves.toBe("applied");
    await expect(check()).resolves.toEqual(REFUSED);
  });

  it("people, who can neither upgrade a post nor change its policy", async () => {
    const { reactor, postId } = world;
    const { state } = await reactor.readPost(postId);
    for (const address of [sam, bo, eli, ada]) {
      const person = await reactor.person(address);
      for (const action of [upgrade({}), setGrant({ grant: hole })]) {
        await expect(person.attempt(postId, [action])).resolves.toBe("denied");
        await expect(
          reactor.doors.send(address, postId, action),
        ).rejects.toThrow("FORBIDDEN");
      }
    }
    expect((await reactor.readPost(postId)).state).toEqual(state);
    await expect(check()).resolves.toEqual(PASSES);
  });

  it("somebody's link under the post", async () => {
    const other = await world.room.post(bo).catch(() => undefined);
    const { reactor, postId, room } = world;
    const target = other ?? (await reactor.newPost(room.driveId, bo));
    const { write } = reactor.client;
    await (
      await write.addRelationship(postId, target, "other")
    ).readable;
    await expect(check()).resolves.toEqual(REFUSED);
  });
});

describe("the way from one policy to another", () => {
  const grant = (id: string, scope = "global"): Grant => ({
    id,
    description: id,
    effect: "allow",
    principal: { anyone: true },
    capability: { can: "read", scope },
  });
  const policy = (...grants: Grant[]): Policy => ({ version: 1, grants });
  const [a, b, c, d] = ["a", "b", "c", "d"].map((id) => grant(id));

  it.each([
    [policy(a, b, c), policy(a, b, c, d)],
    [policy(a, b, c), policy(d, a, b, c)],
    [policy(a, b, c), policy(c, b, a)],
    [policy(a, b, c), policy(d)],
    [policy(a, b, c), policy(b, grant("a", "local"), d, c)],
    [policy(a, b, c, d), policy(d, grant("b", "local"))],
  ])("leads there exactly: %#", (from, to) => {
    let document: PHDocument = Post.utils.createDocument();
    document.state.auth = { ...from, creator: "did:key:x" };
    for (const action of grantsFrom(from, to)) {
      document = applyAuthAction(document, action);
      // Never more than what one of the two allows.
      for (const one of document.state.auth.grants) {
        expect([...from.grants, ...to.grants]).toContainEqual(one);
      }
    }
    expect(document.state.auth.grants).toEqual(to.grants);
  });

  it("is empty between two that are the same", () => {
    expect(grantsFrom(policy(a, b), policy(a, b))).toEqual([]);
  });
});
