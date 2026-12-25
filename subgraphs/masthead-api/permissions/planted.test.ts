/**
 * What strangers can put on the Switchboard to stand in Masthead's way: copies
 * of its documents, and documents that claim one of its ids as their slug.
 */
import { PGlite } from "@electric-sql/pglite";
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import { creationActions } from "document-model";
import type { MockInstance } from "vitest";
import { start } from "../start.js";
import { createTestApi, PEOPLE, refusal } from "../testing.js";
import {
  createTestReactor,
  type Newsroom,
  type Person,
  type TestReactor,
} from "../testing-reactor.js";
import { checkHistory } from "./audit.js";
import { enforcement, testPermissions } from "./enforcement.js";
import {
  findPublication,
  findPublications,
  type PublicationDocument,
} from "./find.js";
import { introduce, introduced } from "./switchboard.js";

const { admin: ada, stranger } = PEOPLE;

let reactor: TestReactor;
let room: Newsroom;
let sam: Person;
let log: MockInstance<typeof console.error>;
beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());
beforeAll(async () => {
  reactor = await createTestReactor();
  room = await reactor.newsroom();
  sam = await reactor.person(stranger);
});
afterAll(() => reactor.stop());

/** Every publication that Masthead finds. */
async function found(): Promise<PublicationDocument[]> {
  const all: PublicationDocument[] = [];
  for await (const publication of findPublications()) all.push(publication);
  return all;
}
const idsOf = (documents: { header: { id: string } }[]) =>
  documents.map(({ header }) => header.id);

describe("a stranger's copies of a publication", () => {
  /** The same in every field, and with the same rights for the same names. */
  async function plant(): Promise<string> {
    const { client, permissions, key } = reactor;
    const original = await client.read.get(room.publicationId);
    const copy = await sam.client.read.newDocument("masthead/publication");
    Object.assign(copy.state, structuredClone(original.state));
    copy.header.sig.publicKey = original.header.sig.publicKey;
    await (
      await client.write.create(copy)
    ).readable;
    const { id } = copy.header;
    for (const { userAddress } of await permissions.getDocumentPermissions(
      room.publicationId,
    )) {
      await permissions.grantPermission(id, userAddress, "READ", stranger);
    }
    await permissions.setDocumentOwner(id, key);
    return id;
  }

  it("are never even loaded", async () => {
    const planted = [await plant(), await plant(), await plant()];
    const { read } = reactor.client;
    const loaded: string[] = [];
    for (const name of ["get", "getMany", "find"] as const) {
      const original = read[name].bind(read) as (
        ...args: unknown[]
      ) => Promise<object>;
      vi.spyOn(read, name).mockImplementation((async (...args: unknown[]) => {
        const result = await original(...args);
        const documents = "results" in result ? result.results : result;
        loaded.push(...idsOf([documents].flat() as never));
        return result;
      }) as never);
    }
    expect(idsOf(await found())).toEqual([room.publicationId]);
    await reactor.create(ada, { name: "Another" });
    await room.run("mastheadUpdateSettings", { slug: "mine" });
    expect(loaded).toContain(room.publicationId);
    for (const id of planted) expect(loaded).not.toContain(id);
  });
});

describe("a stranger's document whose slug is one of our ids", () => {
  /** `createDocument` refuses this, and `executeBatch` doesn't look. */
  async function claim(id: string): Promise<string> {
    const { read, write } = sam.client;
    const document = await read.newDocument(driveDocumentType);
    const { header } = document;
    header.slug = id;
    const batch = await write.executeBatch({
      jobs: [
        {
          key: "0",
          documentId: header.id,
          scope: "document",
          branch: "main",
          actions: creationActions(document, header.protocolVersions ?? {}),
          dependsOn: [],
        },
      ],
    });
    await batch.readable;
    await expect(reactor.client.read.get(id)).rejects.toThrow(/Ambiguous/);
    return header.id;
  }
  /** What an administrator of the Switchboard does about it. */
  const remove = async (id: string) =>
    (await reactor.client.write.deleteDocument(id)).readable;

  const me = (driveId: string, person: string) =>
    reactor.run<{ reason: string | null }>("mastheadMe", { driveId }, person);
  const BLOCKED = refusal("BLOCKED", /its log says which document to delete/);
  const CANT_OPEN = {
    reason: expect.stringMatching(/^You can't open this drive/) as string,
  };
  const logged = () => log.mock.calls.map(([line]) => String(line));

  it("stops nobody else's publication, nor the start", async () => {
    const { publicationId, groups, driveId } = await reactor.newsroom();
    const blockers = {
      publication: await claim(publicationId),
      group: await claim(groups.admins),
      drive: await claim(driveId),
    };
    const other = await reactor.create(ada, { name: "Other" });
    await expect(me(other.driveId, ada)).resolves.toMatchObject({
      member: { role: "ADMIN" },
    });
    await expect(
      room.run("mastheadUpdateSettings", { slug: "own" }),
    ).resolves.toBe(true);
    // It is still there, so nobody else gets its slug.
    expect(idsOf(await found())).toContain(publicationId);

    await start();
    await start();
    expect(logged()).toEqual([
      expect.stringMatching(
        new RegExp(`${driveId}.*administrator.*delete ${blockers.drive}`),
      ),
    ]);
    for (const blocker of Object.values(blockers)) await remove(blocker);
  });

  it.each(["drive", "publication", "group"] as const)(
    "says to the members what to do if it is the id of their %s",
    async (what) => {
      const mine = await reactor.newsroom();
      const { driveId, publicationId, groups } = mine;
      const postId = await mine.post(PEOPLE.author);
      const blocker = await claim(
        { drive: driveId, publication: publicationId, group: groups.editors }[
          what
        ],
      );
      const rename = () => mine.run("mastheadUpdateSettings", { name: "New" });
      const check = () => checkHistory(postId, publicationId);
      await expect(rename()).rejects.toMatchObject(BLOCKED);
      await expect(me(driveId, ada)).resolves.toMatchObject({
        member: null,
        reason: BLOCKED.message,
      });
      await expect(check()).resolves.toEqual({
        ok: false,
        reason: BLOCKED.message,
      });
      expect(logged()).toContainEqual(expect.stringContaining(blocker));
      // Whoever may not open the drive doesn't even learn that it is there.
      await expect(me(driveId, stranger)).resolves.toMatchObject(CANT_OPEN);

      await remove(blocker);
      await expect(rename()).resolves.toBe(true);
      await expect(check()).resolves.toEqual({ ok: true });
    },
  );

  it("keeps a post from being published, and says why", async () => {
    const postId = await room.post(PEOPLE.author);
    const blocker = await claim(postId);
    await expect(checkHistory(postId, room.publicationId)).resolves.toEqual({
      ok: false,
      reason: BLOCKED.message,
    });
    expect(logged()).toContainEqual(expect.stringContaining(blocker));
    await remove(blocker);
  });

  it("is never named if the id isn't that of a document of ours", async () => {
    // Else anybody could have an administrator delete whatever they like.
    const theirs = await reactor.addDrive(ada);
    const blocker = await claim(theirs);
    await expect(me(theirs, ada)).resolves.toMatchObject(CANT_OPEN);
    expect(log).not.toHaveBeenCalled();
    await remove(blocker);
  });

  it("doesn't keep Masthead from testing the permissions", async () => {
    const probe = () =>
      [...reactor.permissions.grants].flatMap(([id, grants]) =>
        grants.has("masthead:probe") ? [id] : [],
      );
    const [before] = probe();
    const blocker = await claim(before);
    // The same Switchboard, started again.
    const { read, write } = reactor.client;
    introduce({ client: { read, write } });
    await testPermissions();
    await expect(enforcement()).resolves.toEqual({ ok: true });
    expect(probe()).toHaveLength(1);
    expect(probe()).not.toContain(before);
    await remove(blocker);
    reactor.activate();
  });
});

describe("many publications", () => {
  it("are read in pages, and only as far as somebody asks", async () => {
    const api = createTestApi();
    const created = new Set<string>();
    for (let n = 0; n < 45; n++) {
      created.add((await api.create(ada, { name: `No. ${n}` })).publicationId);
    }
    const load = vi.spyOn(introduced().client!.read, "getMany");
    for await (const { header } of findPublications()) {
      expect(created).toContain(header.id);
      break;
    }
    const sizes = load.mock.calls.map(([ids]) => ids.length);
    expect(Math.max(...sizes)).toBeLessThan(45);
    expect(sizes.reduce((sum, size) => sum + size)).toBeLessThan(45);
    expect(new Set(idsOf(await found()))).toEqual(created);
    const slugs = (await found()).map(({ state }) => state.global.slug);
    expect(new Set(slugs).size).toBe(45);
    reactor.activate();
  });

  it("go on without one that can't be read, which is logged once", async () => {
    const api = createTestApi();
    const [one, broken, other] = [
      await api.create(ada, { name: "One" }),
      await api.create(ada, { name: "Broken" }),
      await api.create(ada, { name: "Other" }),
    ].map(({ publicationId }) => publicationId);
    const { read } = introduced().client!;
    const getMany = read.getMany.bind(read);
    vi.spyOn(read, "getMany").mockImplementation((ids, ...rest) =>
      ids.includes(broken)
        ? Promise.reject(new Error("Unexpected end of JSON input"))
        : getMany(ids, ...rest),
    );
    expect(idsOf(await found())).toEqual([one, other]);
    await start();
    await api.create(ada, { name: "Next" });
    expect(log).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(new RegExp(`${broken}.*can't be read.*JSON`)),
    );
    reactor.activate();
  });
});

describe("the publication of a drive", () => {
  it("is found wherever a new index of the links puts it", async () => {
    const database = new PGlite();
    const other = await createTestReactor({ database });
    const { driveId, publicationId, post } = await other.newsroom();
    for (let n = 0; n < 5; n++) await post(ada);
    // After a rebuild they all have one date, and a random id decides.
    const { rows } = await database.query<{ table_schema: string }>(
      `SELECT table_schema FROM information_schema.tables WHERE table_name = 'DocumentRelationship'`,
    );
    const table = `"${rows[0].table_schema}"."DocumentRelationship"`;
    await database.query(
      `UPDATE ${table} SET "createdAt" = '2026-01-01', "id" = CASE WHEN "targetId" = $1 THEN 'z' ELSE 'a' END || "id"`,
      [publicationId],
    );
    await expect(findPublication(driveId)).resolves.toMatchObject({
      header: { id: publicationId },
    });
    await other.stop();
    reactor.activate();
  });
});
