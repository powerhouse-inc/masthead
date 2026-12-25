import {
  createAction,
  deriveDocumentId,
  groupDocumentType,
  initializeAuth,
  isDocumentCreator,
  setGrant,
  type Action,
} from "document-model";
import { Post } from "../../../document-models/post/index.js";
import { Publication } from "../../../document-models/publication/index.js";
import { PEOPLE, SET_UP } from "../testing.js";
import {
  attempt,
  createTestReactor,
  dated,
  type Newsroom,
  type TestReactor,
} from "../testing-reactor.js";
import { checkHistory } from "./audit.js";
import { createDocument, isMarked, isOurs, type Origin } from "./create.js";
import { findAll, findPublication } from "./find.js";
import { groupPolicy, postPolicy } from "./policy.js";

const { actions } = Post;
const at = "2026-01-01T00:00:00.000Z";
const ada = { id: PEOPLE.author };

let reactor: TestReactor;
let room: Newsroom;
beforeAll(async () => {
  reactor = await createTestReactor();
  room = await reactor.newsroom();
}, 60_000);
afterEach(() => vi.restoreAllMocks());
afterAll(() => reactor.stop());

const createGroup = (first: Action[] = [], origin?: Origin) =>
  createDocument({
    origin,
    type: groupDocumentType,
    listed: false,
    policy: groupPolicy(reactor.key),
    global: { name: "Group", description: room.driveId, members: [] },
    first,
    driveId: room.driveId,
  });

const groupAction = (type: string, address: string) =>
  createAction(type, { address }, undefined, undefined, "global");

describe("a new document", () => {
  it("has its policy and its first state from the start", async () => {
    const postId = await room.post(ada.id);
    const post = await reactor.readPost(postId);
    expect(post.state.auth.creator).toBe(reactor.key);
    const { publicKey } = post.header.sig;
    expect(isDocumentCreator(publicKey, reactor.key)).toBe(true);
    expect(post.state.global).toMatchObject({ title: "Hello", author: ada });
    await expect(reactor.operations(postId)).resolves.toEqual([]);
    const policy = postPolicy(reactor.key, room.groups);
    await expect(isOurs(post, policy, room.driveId)).resolves.toBe(true);
    const [create, upgrade] = await reactor.operations(postId, "document");
    expect(create.action.type).toBe("CREATE_DOCUMENT");
    expect(upgrade.action.input).toMatchObject({
      initialState: { auth: { creator: reactor.key, grants: policy.grants } },
    });
  });

  it("can't be changed with a date before its policy, its members or itself", async () => {
    const postId = await room.post(ada.id);
    const { state } = await reactor.readPost(postId);
    const stranger = await reactor.person(PEOPLE.stranger);
    const mine = { by: stranger.by, at };
    const setUp = {
      publicationId: "p",
      driveId: "d",
      title: "Mine",
      status: "DRAFT",
    } as const;
    const attempts: Action[] = [
      actions.setUp({ ...setUp, ...mine }),
      actions.editContent({ body: "Mine", ...mine }),
      actions.editContent({ body: "Mine", by: ada, at }),
      actions.submit({ by: ada, at }),
      initializeAuth({ version: 1, grants: [] }),
    ];
    const year = 365 * 86_400_000;
    for (const when of [
      Date.now(),
      Date.now() - year,
      0,
      "0001-01-01T00:00:00Z",
    ]) {
      for (const action of attempts) {
        const outcome = await stranger.attempt(postId, [
          { ...dated(action, when), id: crypto.randomUUID() },
        ]);
        expect([action.type, when, outcome]).toEqual([
          action.type,
          when,
          action.type === "INITIALIZE_AUTH"
            ? expect.stringMatching(/^(denied|refused)/)
            : "denied",
        ]);
      }
    }
    expect((await reactor.readPost(postId)).state).toEqual(state);
  });

  it("can't be joined with an old date", async () => {
    const group = await createGroup();
    const stranger = await reactor.person(PEOPLE.stranger);
    const join = groupAction("ADD_MEMBER", stranger.address);
    for (const when of [Date.now(), Date.now() - 86_400_000, 0]) {
      await expect(stranger.attempt(group, [dated(join, when)])).resolves.toBe(
        "denied",
      );
    }
  });

  it("is closed to the Switchboard's visitors before it exists", async () => {
    const protect = vi.spyOn(reactor.permissions, "setDocumentProtection");
    protect.mockImplementationOnce(async (id) => {
      await expect(reactor.client.read.get(id)).rejects.toThrow();
      reactor.permissions.protected.add(id);
    });
    const group = await createGroup();
    expect(protect).toHaveBeenCalledExactlyOnceWith(group, true);
  });

  it("isn't created if it can't be closed", async () => {
    vi.spyOn(
      reactor.permissions,
      "setDocumentProtection",
    ).mockRejectedValueOnce(new Error("database is gone"));
    const batch = vi.spyOn(reactor.client.write, "executeBatch");
    await expect(createGroup()).rejects.toThrow("database is gone");
    expect(batch).not.toHaveBeenCalled();
  });

  it("gets no place in the drive if a part of it is missing", async () => {
    const groups = () =>
      findAll({ type: groupDocumentType, parentId: room.driveId });
    const before = await groups();
    const { write } = reactor.client;
    const executeBatch = write.executeBatch.bind(write);
    // A reducer refuses the first action. For the reactor that is no failure.
    await expect(
      createGroup([groupAction("REMOVE_MEMBER", ada.id)]),
    ).rejects.toThrow("incomplete");
    // The Switchboard stops after the creation, or before the last step.
    vi.spyOn(write, "executeBatch").mockImplementationOnce(({ jobs }) =>
      executeBatch({ jobs: jobs.slice(0, 1) }).then(() => {
        throw new Error("stopped");
      }),
    );
    await expect(createGroup()).rejects.toThrow("stopped");
    vi.spyOn(write, "addRelationship").mockRejectedValueOnce(
      new Error("stopped"),
    );
    await expect(createGroup()).rejects.toThrow("stopped");
    await expect(groups()).resolves.toEqual(before);

    const after = await createGroup();
    await expect(groups()).resolves.toHaveLength(before.length + 1);
    expect(before.map(({ header }) => header.id)).not.toContain(after);
  });

  const newOrigin = (): Origin => ({
    nonce: crypto.randomUUID(),
    createdAtUtcIso: new Date().toISOString(),
  });

  it("is finished, and not made again, if only the last steps are missing", async () => {
    const { write } = reactor.client;
    const groups = () => findAll({ type: groupDocumentType });
    const before = await groups();
    const origin = newOrigin();
    const link = vi.spyOn(write, "addRelationship");
    link.mockRejectedValueOnce(new Error("stopped"));
    await expect(createGroup([], origin)).rejects.toThrow("stopped");
    const id = await createGroup([], origin);
    await expect(groups()).resolves.toHaveLength(before.length + 1);
    const { header } = await reactor.client.read.get(id);
    expect(header.createdAtUtcIso).toBe(origin.createdAtUtcIso);
    link.mockClear();
    await expect(createGroup([], origin)).resolves.toBe(id);
    expect(link).not.toHaveBeenCalled();
    // A document of ours, but for something else.
    const elsewhere = await reactor.addDrive(PEOPLE.admin);
    await expect(
      createDocument({
        origin,
        type: groupDocumentType,
        listed: false,
        policy: groupPolicy(reactor.key),
        global: { name: "Group", description: elsewhere, members: [] },
        driveId: elsewhere,
      }),
    ).rejects.toThrow(/Somebody else/);
  });

  it("is never taken for one that somebody else has made with its id", async () => {
    const { read, write } = reactor.client;
    /** Whoever chose the origin can make a document with it, too. */
    const plant = async (origin: Origin) => {
      const theirs = await read.newDocument(groupDocumentType);
      const { header } = theirs;
      header.createdAtUtcIso = origin.createdAtUtcIso;
      header.sig.nonce = origin.nonce;
      header.id = deriveDocumentId({
        documentType: groupDocumentType,
        ...origin,
        protocolVersions: header.protocolVersions ?? {},
      });
      await (
        await write.create(theirs)
      ).readable;
      return header.id;
    };
    const origin = newOrigin();
    const planted = await plant(origin);
    await expect(createGroup([], origin)).rejects.toThrow(/Somebody else/);
    await expect(isMarked(planted)).resolves.toBe(false);
    // Nor if it comes just before the creation.
    const next = newOrigin();
    const late = await plant(next);
    vi.spyOn(write, "isDocumentIdTaken").mockResolvedValueOnce(false);
    await expect(createGroup([], next)).rejects.toThrow();
    await expect(isMarked(late)).resolves.toBe(false);
  });

  it("says which drive it is for", async () => {
    await expect(
      createDocument({
        type: groupDocumentType,
        listed: false,
        policy: groupPolicy(reactor.key),
        global: { name: "Group", description: "", members: [] },
        driveId: room.driveId,
      }),
    ).rejects.toThrow(/which drive/);
  });

  it("has a name that tells nothing", async () => {
    const nameOf = async (id: string) =>
      (await reactor.client.read.get(id)).header.name;
    await expect(nameOf(await room.post(ada.id))).resolves.toBe("Post");
    await expect(nameOf(room.publicationId)).resolves.toBe("Publication");
    await expect(nameOf(room.groups.admins)).resolves.toBe("Group");
  });

  it("is listed in the drive only if it should be", async () => {
    const postId = await room.post(ada.id);
    const group = await createGroup();
    const { results } = await reactor.client.read.drives.listNodes(
      room.driveId,
    );
    const listed = results.map(({ id }) => id);
    expect(listed).toContain(postId);
    expect(listed).toContain(room.publicationId);
    expect(listed).not.toContain(group);
  });
});

describe("a document that only looks like ours", () => {
  /** A copy of the publication in every field, created by somebody else. */
  async function plant(driveId: string) {
    const { client } = reactor;
    const original = await client.read.get(room.publicationId);
    const copy = await client.read.newDocument("masthead/publication");
    const state = structuredClone(original.state);
    const { global } = state as unknown as { global: { members: object[] } };
    const sam = { id: PEOPLE.stranger, name: "Sam", role: "ADMIN" };
    global.members.push({ ...sam, addedAt: at });
    Object.assign(copy.state, state);
    copy.header.sig.publicKey = original.header.sig.publicKey;
    // Whoever may write to the drive can do this, with the Switchboard's help.
    await (
      await client.write.drives.addFile(driveId, copy)
    ).readable;
    const planted = await client.read.get(copy.header.id);
    expect(Publication.utils.isDocumentOfType(planted)).toBe(true);
    expect(planted.state.auth).toEqual(original.state.auth);
    return copy.header.id;
  }

  it("isn't used if it is a second publication, only the older one is", async () => {
    const driveId = await reactor.addDrive(PEOPLE.admin);
    const { publicationId } = await reactor.run<{ publicationId: string }>(
      "mastheadSetUp",
      { driveId, ...SET_UP },
      PEOPLE.admin,
    );
    const first = await findPublication(driveId);
    if (!first) throw new Error("There is no publication");
    const again = (when: number) => {
      vi.useFakeTimers({ toFake: ["Date"], now: when });
      const { auth, global } = first.state;
      return createDocument({
        type: "masthead/publication",
        listed: true,
        policy: { version: 1, grants: auth.grants },
        global,
        driveId,
      }).finally(() => vi.useRealTimers());
    };
    const found = async () => (await findPublication(driveId))?.header.id;
    const younger = await again(Date.now());
    await expect(found()).resolves.toBe(publicationId);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const post = await reactor.newPost(driveId, PEOPLE.admin);
    await expect(checkHistory(post, younger)).resolves.toMatchObject({
      ok: false,
    });
    log.mockRestore();
    // Whatever order they come in.
    const older = await again(Date.now() - 3_600_000);
    await expect(found()).resolves.toBe(older);
  });

  it("isn't used if it is ours, but has no place in the drive yet", async () => {
    const driveId = await reactor.addDrive(PEOPLE.admin);
    const { write } = reactor.client;
    const link = write.addRelationship.bind(write);
    let count = 0;
    // Three groups come first.
    vi.spyOn(write, "addRelationship").mockImplementation((...call) =>
      ++count === 4 ? Promise.reject(new Error("stopped")) : link(...call),
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const setUp = () =>
      reactor.run("mastheadSetUp", { driveId, ...SET_UP }, PEOPLE.admin);
    await expect(setUp()).rejects.toThrow(/Try again/);
    await expect(findPublication(driveId)).resolves.toBeUndefined();
    await expect(setUp()).resolves.toBeTruthy();
    log.mockRestore();
  });

  it("is never taken for the publication", async () => {
    const driveId = await reactor.addDrive(PEOPLE.admin);
    const { permissions } = reactor;
    const planted = await plant(driveId);
    await expect(findPublication(driveId)).resolves.toBeUndefined();
    // The Switchboard writes down who created it. That person may protect it,
    // give anyone access to it, and even give it away.
    permissions.owners.set(planted, PEOPLE.stranger);
    permissions.protected.add(planted);
    permissions.of(planted).set(reactor.key.toLowerCase(), "READ");
    await expect(isMarked(planted)).resolves.toBe(false);
    permissions.owners.set(planted, "");
    await expect(isMarked(planted)).resolves.toBe(false);
    await expect(findPublication(driveId)).resolves.toBeUndefined();
  });

  it("isn't even where every document is protected from the start", async () => {
    // Nobody is signed in, so it has no owner.
    const planted = await plant(await reactor.addDrive());
    reactor.permissions.protected.add(planted);
    await expect(isMarked(planted)).resolves.toBe(false);
  });

  it("is one of ours whose policy has been changed", async () => {
    const postId = await room.post(ada.id);
    const policy = postPolicy(reactor.key, room.groups);
    const [grant] = policy.grants;
    await attempt(reactor.client, postId, [
      setGrant({ grant: { ...grant, principal: { anyone: true } } }),
    ]);
    await expect(
      isOurs(await reactor.readPost(postId), policy, room.driveId),
    ).resolves.toBe(false);
  });
});
