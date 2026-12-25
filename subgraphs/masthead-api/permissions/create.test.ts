import {
  createAction,
  groupDocumentType,
  initializeAuth,
  isDocumentCreator,
  setGrant,
  type Action,
} from "document-model";
import { Post } from "../../../document-models/post/index.js";
import { Publication } from "../../../document-models/publication/index.js";
import { PEOPLE } from "../testing.js";
import {
  attempt,
  createTestReactor,
  dated,
  type Newsroom,
  type TestReactor,
} from "../testing-reactor.js";
import { createDocument, isMarked, isOurs } from "./create.js";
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

const createGroup = (first: Action[] = []) =>
  createDocument({
    type: groupDocumentType,
    name: "Group",
    listed: false,
    policy: groupPolicy(reactor.key),
    global: { name: "Group", description: "", members: [] },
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
    await expect(isOurs(post, policy)).resolves.toBe(true);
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
    await expect(isOurs(await reactor.readPost(postId), policy)).resolves.toBe(
      false,
    );
  });
});
