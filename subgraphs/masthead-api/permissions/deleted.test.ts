/**
 * What becomes of a publication when a part of it is deleted past Masthead: by
 * an administrator of the Switchboard, or by somebody whom one has given a right
 * to write.
 */
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import { createAction, groupDocumentType } from "document-model";
import type { MockInstance } from "vitest";
import { start } from "../start.js";
import { PEOPLE, refusal } from "../testing.js";
import {
  claimSlug,
  createTestReactor,
  ENFORCES,
  type Newsroom,
  type TestReactor,
} from "../testing-reactor.js";
import { checkHistory } from "./audit.js";
import { findPublication } from "./find.js";
import { peopleIn } from "./groups.js";

// Each test starts a Switchboard of its own.
vi.setConfig({ testTimeout: 60_000 });

const { admin: ada, author: bo, stranger: sam } = PEOPLE;

let reactor: TestReactor;
let log: MockInstance<typeof console.error>;
beforeEach(async () => {
  reactor = await createTestReactor();
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  return reactor.stop();
});
const logged = () =>
  log.mock.calls
    .map(([line]) => String(line))
    .filter((line) => line.includes("[masthead]"));

const remove = async (id: string) =>
  (await reactor.client.write.deleteDocument(id)).readable;
/** The same without its links, which can't be taken back from a deleted drive. */
const removeAlone = async (documentId: string) => {
  const type = "DELETE_DOCUMENT";
  const input = { documentId };
  const action = createAction(type, input, undefined, undefined, "document");
  const { write } = reactor.client;
  await (
    await write.execute(documentId, "main", [action])
  ).readable;
};
const isThere = async (id: string) =>
  (await reactor.client.read.getMany([id])).length > 0;
/** The slug of the publication in a drive. */
const slugIn = async (driveId: string) =>
  (await findPublication(driveId as Newsroom["driveId"]))?.state.global.slug;

describe("a drive that somebody has deleted", () => {
  const origin = "a-random-text-from-the-app";

  /** A finished publication, and the ids of all that belongs to it. */
  async function deleted() {
    const { driveId, publicationId } = await reactor.create(ada, { origin });
    const groups = (await reactor.findAll(groupDocumentType)).filter(
      ({ state }) =>
        (state as unknown as { global: { description: string } }).global
          .description === driveId,
    );
    expect(groups).toHaveLength(ENFORCES ? 3 : 0);
    const postId = await reactor.newPost(driveId, ada);
    await remove(driveId);
    const parts = [publicationId, ...groups.map(({ header }) => header.id)];
    return { driveId, publicationId, parts, postId };
  }
  const left = async (parts: string[]) =>
    (await Promise.all(parts.map(isThere))).filter(Boolean).length;

  it("isn't returned by the same call again, which makes a new one", async () => {
    const { driveId, parts } = await deleted();
    const next = await reactor.create(ada, { origin });
    expect(next.driveId).not.toBe(driveId);
    await expect(isThere(next.driveId)).resolves.toBe(true);
    await expect(left(parts)).resolves.toBe(0);
    await expect(slugIn(next.driveId)).resolves.toBe("the-daily");
    // From now on it is that one.
    await expect(reactor.create(ada, { origin })).resolves.toEqual(next);
    expect(logged()).toEqual([]);
  });

  it("is no place to work, though its publication is still there", async () => {
    const { driveId, publicationId, postId } = await deleted();
    await expect(isThere(publicationId)).resolves.toBe(true);
    for (const [name, args] of [
      ["mastheadUpdateSettings", { name: "New" }],
      ["mastheadAddMember", { id: sam, name: "Sam", role: "ADMIN" }],
    ] as const) {
      await expect(
        reactor.run(name, { driveId, ...args }, ada),
      ).rejects.toMatchObject(refusal("DRIVE_LINKED", /changed past Masthead/));
    }
    await expect(
      reactor.run("mastheadMe", { driveId }, ada),
    ).resolves.toMatchObject({ member: null });
    await expect(checkHistory(postId, publicationId)).resolves.toMatchObject({
      ok: false,
    });
  });

  it("keeps its slug from nobody", async () => {
    await deleted();
    const other = await reactor.create(sam);
    await expect(slugIn(other.driveId)).resolves.toBe("the-daily");
  });

  it("takes its publication and groups with it at the next start", async () => {
    const { driveId, parts, postId } = await deleted();
    const other = await reactor.create(sam);
    await start();
    await expect(left(parts)).resolves.toBe(0);
    expect(logged()).toEqual([
      expect.stringMatching(
        new RegExp(`${driveId}: it was deleted, so .*posts are still`),
      ),
    ]);
    // Nobody asked for that.
    await expect(isThere(postId)).resolves.toBe(true);
    await expect(slugIn(other.driveId)).resolves.toBe("the-daily");

    log.mockClear();
    await start();
    expect(logged()).toEqual([]);
    const next = await reactor.create(ada, { origin });
    expect(next.driveId).not.toBe(driveId);
    await expect(isThere(next.driveId)).resolves.toBe(true);
  });

  it("is gone for good, though somebody has claimed its id and those of the rest", async () => {
    const { driveId, parts, postId } = await deleted();
    const stranger = await reactor.person(sam);
    // One of the groups was deleted by hand, too.
    const [, group] = parts;
    if (group) await removeAlone(group);
    const theirs: string[] = [];
    for (const id of [driveId, ...parts]) {
      theirs.push(await claimSlug(stranger, id));
    }
    // Now each of these ids leads to a document of theirs.
    await expect(reactor.client.read.get(driveId)).resolves.toMatchObject({
      header: { id: theirs[0] },
    });
    const states = () => reactor.client.read.getMany(theirs);
    const before = await states();

    const other = await reactor.create(sam);
    await expect(slugIn(other.driveId)).resolves.toBe("the-daily");
    await start();
    await expect(left(parts)).resolves.toBe(0);
    await expect(isThere(postId)).resolves.toBe(true);
    expect(logged()).toContainEqual(
      expect.stringMatching(new RegExp(`${driveId}: it was deleted, so `)),
    );
    log.mockClear();
    await start();
    expect(logged()).toEqual([]);
    const next = await reactor.create(ada, { origin });
    expect(next.driveId).not.toBe(driveId);
    await expect(isThere(next.driveId)).resolves.toBe(true);
    await expect(states()).resolves.toEqual(before);
  });

  it("does so however often it breaks off", async () => {
    const { parts } = await deleted();
    const { write } = reactor.client;
    const execute = write.execute.bind(write);
    const counts: number[] = [];
    for (let n = 0; n < 5; n++) {
      let calls = 0;
      const spy = vi
        .spyOn(write, "execute")
        .mockImplementation(async (...args) => {
          if (++calls > 1) throw new Error("the process is gone");
          return execute(...args);
        });
      await start();
      spy.mockRestore();
      counts.push(await left(parts));
    }
    expect(counts).toEqual(ENFORCES ? [3, 2, 1, 0, 0] : [0, 0, 0, 0, 0]);
  });

  it.each([
    ["nothing", undefined],
    // It was made by somebody else, has the drive's id as its slug, and is gone.
    ["a stranger's deleted document", "theirs"],
  ])("loses nothing if its id finds %s at the moment", async (_, found) => {
    const { driveId, publicationId } = await reactor.create(ada, { origin });
    const { read, write } = reactor.client;
    const getMany = read.getMany.bind(read);
    const get = read.get.bind(read);
    // As while the reactor reads its documents in again.
    vi.spyOn(read, "getMany").mockImplementation((ids, ...rest) =>
      getMany(
        ids.filter((id) => id !== driveId),
        ...rest,
      ),
    );
    vi.spyOn(read, "get").mockImplementation((id, ...rest) =>
      id !== driveId
        ? get(id, ...rest)
        : found
          ? Promise.resolve({
              header: { id: found },
              state: { document: { isDeleted: true } },
            } as never)
          : Promise.reject(new Error(`Document not found: ${id}`)),
    );
    const execute = vi.spyOn(write, "execute");
    await start();
    await reactor.create(ada, { origin }).catch(() => undefined);
    const other = await reactor.create(sam);
    await expect(slugIn(other.driveId)).resolves.toBe("the-daily-2");
    const types = execute.mock.calls.flatMap(([, , sent]) =>
      sent.map(({ type }) => type),
    );
    expect(types).not.toContain("DELETE_DOCUMENT");
    vi.restoreAllMocks();
    await expect(isThere(publicationId)).resolves.toBe(true);
    await expect(reactor.create(ada, { origin })).resolves.toMatchObject({
      driveId,
    });
  });
});

describe("a publication without the note that it is finished", () => {
  it("is named at the start, once somebody has taken the note away", async () => {
    const { driveId, publicationId } = await reactor.create(ada);
    const { permissions } = reactor;
    const note = "masthead:publications";
    await start();
    expect(logged()).toEqual([]);
    await permissions.revokePermission(publicationId, note);
    await start();
    expect(logged()).toEqual([
      expect.stringMatching(
        new RegExp(`${publicationId}: .*masthead:publications.*${driveId}`),
      ),
    ]);
    await expect(isThere(publicationId)).resolves.toBe(true);
    // Whoever runs the Switchboard puts back what the log says.
    await permissions.grantPermission(publicationId, note, "READ", reactor.key);
    log.mockClear();
    await start();
    expect(logged()).toEqual([]);
    await expect(slugIn(driveId)).resolves.toBe("the-daily");
  });

  it("isn't named if it was never finished, or is deleted", async () => {
    const { write } = reactor.client;
    vi.spyOn(write, "addRelationship").mockRejectedValueOnce(
      new Error("stopped"),
    );
    await expect(reactor.create(ada)).rejects.toThrow(/Try again/);
    const { publicationId } = await reactor.create(sam);
    await reactor.permissions.revokePermission(
      publicationId,
      "masthead:publications",
    );
    await remove(publicationId);
    log.mockClear();
    await start();
    expect(logged()).toEqual([]);
  });
});

describe("somebody with a right to write from an administrator", () => {
  /** What Powerhouse asks before it deletes a document: only this. */
  async function deleteAs(person: string, id: string) {
    await reactor.permissions.grantPermission(id, person, "WRITE", ada);
    await reactor.doors.remove(person, id);
  }

  it("can delete a document, and gains nothing by it", async () => {
    const room = await reactor.newsroom();
    const post = await room.post(bo);
    const { driveId, publicationId, groups } = room;
    await expect(reactor.doors.remove(sam, post)).rejects.toThrow("FORBIDDEN");

    await deleteAs(sam, post);
    await expect(checkHistory(post, publicationId)).resolves.toEqual({
      ok: false,
      reason: expect.stringMatching(/doesn't exist any more/) as string,
    });

    // Without one of its groups, a publication stands still.
    const other = await room.post(bo);
    if (ENFORCES) {
      await deleteAs(sam, groups.editors);
      await expect(
        room.run("mastheadUpdateSettings", { name: "New" }),
      ).rejects.toMatchObject(refusal("DRIVE_LINKED", /changed past Masthead/));
      await expect(checkHistory(other, publicationId)).resolves.toMatchObject({
        ok: false,
        reason: expect.stringMatching(/Open its drive/) as string,
      });
    }
    const left = (await findPublication(driveId))!;
    await expect(peopleIn(left, "ADMIN")).resolves.toEqual([ada]);

    // Without the publication, its drive is none any more.
    await deleteAs(sam, publicationId);
    await expect(
      room.run("mastheadUpdateSettings", { name: "New" }),
    ).rejects.toMatchObject(refusal("NOT_SET_UP", /isn't a publication/));
    await expect(checkHistory(other, publicationId)).resolves.toMatchObject({
      ok: false,
    });
    await start();
    await expect(isThere(driveId)).resolves.toBe(true);
    await expect(isThere(other)).resolves.toBe(true);
  });

  it("doesn't make a repeated call return what is gone", async () => {
    const origin = "a-random-text-from-the-app";
    const { publicationId, driveId } = await reactor.create(ada, { origin });
    await deleteAs(sam, publicationId);
    await expect(reactor.create(ada, { origin })).rejects.toMatchObject(
      refusal("DELETED", /was deleted.*Reload the page/),
    );
    await expect(isThere(driveId)).resolves.toBe(true);
    const drives = await reactor.findAll(driveDocumentType);
    // Masthead's own, too.
    expect(drives).toHaveLength(2);
  });
});
