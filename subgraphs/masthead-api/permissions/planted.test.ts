/**
 * What strangers can put on the Switchboard to stand in Masthead's way: copies
 * of its documents, and documents that claim one of its ids as their slug.
 */
import { PGlite } from "@electric-sql/pglite";
import { createTestApi, PEOPLE } from "../testing.js";
import {
  createTestReactor,
  type Newsroom,
  type Person,
  type TestReactor,
} from "../testing-reactor.js";
import {
  findPublication,
  findPublications,
  type PublicationDocument,
} from "./find.js";
import { introduced } from "./switchboard.js";

const { admin: ada, stranger } = PEOPLE;

let reactor: TestReactor;
let room: Newsroom;
let sam: Person;
const log = vi.spyOn(console, "error").mockImplementation(() => {});
beforeAll(async () => {
  reactor = await createTestReactor();
  room = await reactor.newsroom();
  sam = await reactor.person(stranger);
});
afterEach(() => {
  vi.restoreAllMocks();
  log.mockReset();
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
