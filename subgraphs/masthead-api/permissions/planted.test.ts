/**
 * What strangers can put on the Switchboard to stand in Masthead's way: copies
 * of its documents, and documents that claim one of its ids as their slug.
 */
import { PGlite } from "@electric-sql/pglite";
import {
  driveDocumentType,
  setDriveName,
} from "@powerhousedao/shared/document-drive";
import {
  createAction,
  creationActions,
  groupDocumentType,
  type DocumentModelModule,
} from "document-model";
import type { MockInstance } from "vitest";
import {
  ConnectionV1,
  WorkflowV1,
} from "@powerhousedao/workflow/document-models";
import type { BaseSubgraph, Context } from "@powerhousedao/reactor-api";
import { findDocument, needDocument } from "../engine/documents.js";
import { requirePostToRead } from "../post-access.js";
import { forgetRooms } from "../room/rooms.js";
import { Post } from "../../../document-models/post/index.js";
import { Publication } from "../../../document-models/publication/index.js";
import { start } from "../start.js";
import { createTestApi, PEOPLE } from "../testing.js";
import {
  createTestReactor,
  ENFORCES,
  signed,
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
import { keepFree, withOwnId } from "./own-id.js";
import { introduce, introduced } from "./switchboard.js";

// Some tests let somebody loop for seconds, and wait until it is over.
vi.setConfig({ testTimeout: 60_000 });

const PARTS = (["drive", "publication", "group", "post"] as const).filter(
  (part) => ENFORCES || part !== "group",
);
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
  const author = PEOPLE.author;

  /** `createDocument` refuses this, and `executeBatch` doesn't look. */
  async function claim(id: string, own?: string): Promise<string> {
    const { read, write } = sam.client;
    const document = await read.newDocument(driveDocumentType);
    const { header } = document;
    header.slug = id;
    if (own !== undefined) {
      // As documents were once: their maker chose the id.
      header.id = own;
      header.protocolVersions = { "base-reducer": 1 };
    }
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
    return header.id;
  }
  const isClaimed = (id: string) =>
    reactor.client.read.resolveIdOrSlug(id).then(
      (found) => found !== id,
      () => true,
    );
  /** Any change of it claims the slug again, for all that reads. */
  const change = (documentId: string, name = "Again") =>
    sam.attempt(documentId, [setDriveName({ name })]);
  /** The same, and then deletes the document and keeps the slug. */
  async function claimAndLeave(id: string): Promise<string> {
    const blocker = await claim(id);
    const input = { documentId: blocker, keepSlug: true };
    const erase = createAction(
      "DELETE_DOCUMENT",
      input,
      undefined,
      undefined,
      "document",
    );
    await expect(sam.attempt(blocker, [erase])).resolves.toBe("applied");
    return blocker;
  }
  /** All that there is to know about a document. */
  const everythingOf = async (id: string) =>
    structuredClone([
      await reactor.client.read.getMany([id]),
      await reactor.operations(id, "document"),
      await reactor.operations(id),
    ]);

  const me = (driveId: string, person: string) =>
    reactor.run<{ reason: string | null }>("mastheadMe", { driveId }, person);
  const CANT_OPEN = {
    reason: expect.stringMatching(/^You can't open this drive/) as string,
  };
  const logged = () =>
    log.mock.calls
      .map(([line]) => String(line))
      .filter((line) => line.includes("[masthead]"));

  /** A publication with a post, and everything that people do there. */
  async function atWork() {
    const mine = await reactor.newsroom();
    const { driveId, publicationId, groups } = mine;
    const postId = await mine.post(author);
    const ids = {
      drive: driveId,
      publication: publicationId,
      group: groups.editors,
      post: postId,
    };
    let count = 0;
    const work = async () => {
      const name = `No. ${++count}`;
      const at = new Date().toISOString();
      const edit = Post.actions.editContent({
        title: name,
        by: { id: author },
        at,
      });
      await expect(me(driveId, ada)).resolves.toMatchObject({
        member: { role: "ADMIN" },
      });
      await mine.run("mastheadUpdateSettings", { name });
      const role = count % 2 ? "AUTHOR" : "EDITOR";
      await mine.run("mastheadSetMemberRole", { id: PEOPLE.editor, role });
      const { signer } = await reactor.person(author);
      const steps = await reactor.made(postId, [edit]);
      const actions = await signed(signer, postId, steps);
      await reactor.run("mastheadSend", { postId, actions }, author);
      await expect(checkHistory(postId, publicationId)).resolves.toEqual({
        ok: true,
      });
    };
    return { ...mine, postId, ids, work };
  }

  it.each(PARTS)(
    "is in nobody's way, and only loses the slug, if it is that of the %s",
    async (what) => {
      const { driveId, ids, work } = await atWork();
      const blocker = await claim(ids[what]);
      await expect(isClaimed(ids[what])).resolves.toBe(true);
      const before = await everythingOf(blocker);
      await work();
      await vi.waitFor(async () =>
        expect(await isClaimed(ids[what])).toBe(false),
      );
      await expect(everythingOf(blocker)).resolves.toEqual(before);
      expect(logged()).toEqual([
        expect.stringMatching(
          new RegExp(`${ids[what]}.*${blocker}.*taken .*nothing else`),
        ),
      ]);
      // Whoever may not open the drive learns nothing, not even now.
      await expect(me(driveId, stranger)).resolves.toMatchObject(CANT_OPEN);
      await work();
    },
  );

  it("doesn't keep Connect from what a member has only looked at", async () => {
    const { driveId, publicationId, postId } = await atWork();
    const looks: [string, () => Promise<unknown>][] = [
      [driveId, () => me(driveId, ada)],
      [publicationId, () => me(driveId, ada)],
      [postId, () => requirePostToRead(asking, postId)],
    ];
    const asking = {
      request: {
        user: { address: ada, chainId: 1, networkId: "eip155" },
        clients: { read: reactor.client.read },
        headers: {},
      } as unknown as Context,
      subgraph: {
        resolveCanonicalDocumentId: (id: string) => Promise.resolve(id),
        canReadDocument: () => Promise.resolve(true),
      } as unknown as BaseSubgraph,
    };
    for (const [id, look] of looks) {
      await claim(id);
      await look();
      await vi.waitFor(async () => expect(await isClaimed(id)).toBe(false));
    }
  });

  it("is never opened instead of the drive, with a room or without", async () => {
    const { driveId, publicationId } = await atWork();
    await claim(driveId);
    forgetRooms();
    const rights = vi.spyOn(reactor.subgraph, "canReadDocument");
    for (let count = 0; count < 2; count++) {
      await expect(
        reactor.run("mastheadRoom", { driveId }, ada),
      ).resolves.toMatchObject({ publication: { id: publicationId } });
    }
    expect(rights.mock.calls.map(([id]) => id)).toEqual([driveId, driveId]);
    await expect(isClaimed(driveId)).resolves.toBe(true);
  });

  it.each(PARTS)(
    "isn't either once it is deleted, though its slug was kept (%s)",
    async (what) => {
      const { ids, work } = await atWork();
      await claimAndLeave(ids[what]);
      await work();
      await vi.waitFor(async () =>
        expect(await isClaimed(ids[what])).toBe(false),
      );
    },
  );

  it("is noticed at the start, too, and stops nobody else's publication", async () => {
    const { ids, publicationId } = await atWork();
    const blockers = [
      await claim(ids.drive),
      await claim(publicationId),
      await claim(ids.group),
    ];
    const other = await reactor.create(ada, { name: "Other" });
    await expect(me(other.driveId, ada)).resolves.toMatchObject({
      member: { role: "ADMIN" },
    });
    await expect(
      room.run("mastheadUpdateSettings", { slug: "own" }),
    ).resolves.toBe(true);
    expect(idsOf(await found())).toContain(publicationId);
    await start();
    await expect(isClaimed(ids.drive)).resolves.toBe(false);
    await expect(isClaimed(publicationId)).resolves.toBe(false);
    for (const blocker of blockers.slice(0, 2)) {
      expect(logged()).toContainEqual(expect.stringContaining(blocker));
    }
  });

  it("keeps whatever isn't the id of a document of ours", async () => {
    // Somebody's own document, and a word that a publication has as its slug.
    const theirs = await reactor.addDrive(ada);
    const slugs = [theirs, "the-daily"];
    const blockers = [await claim(theirs), await claim("the-daily")];
    const { work } = await atWork();
    await work();
    await expect(me(theirs, ada)).resolves.toMatchObject(CANT_OPEN);
    await me("the-daily", ada);
    await start();
    expect(logged()).toEqual([]);
    // Not even if somebody asks for it: only our mark counts.
    const { read } = reactor.client;
    await keepFree(theirs);
    await expect(
      withOwnId(() => read.resolveIdOrSlug(theirs), "readable"),
    ).rejects.toThrow(/Ambiguous/);
    await expect(read.resolveIdOrSlug(slugs[0])).rejects.toThrow(/Ambiguous/);
    expect(logged()).toEqual([]);
    await expect(read.resolveIdOrSlug(slugs[1])).resolves.toBe(blockers[1]);
  });

  it("is in the way of a write for as long as it takes to free the id", async () => {
    const { publicationId, run } = await atWork();
    const time = async (task: () => Promise<unknown>) => {
      const start = performance.now();
      await task();
      return performance.now() - start;
    };
    const rename = () => run("mastheadUpdateSettings", { tagline: "New" });
    await rename();
    const usual = await time(rename);
    await claim(publicationId);
    // About 20 ms by itself, and more on a busy computer.
    expect(await time(rename)).toBeLessThan(usual + 1500);
  });

  /** Counts what Masthead does to free ids, by the jobs it sends. */
  function countFrees() {
    const execute = vi.spyOn(reactor.client.write, "execute");
    return () =>
      execute.mock.calls.filter(([, , [action]]) => /^CREATE/.test(action.type))
        .length;
  }

  it("costs its maker more than us if it claims the id in a loop", async () => {
    const { ids, work } = await atWork();
    const blocker = await claim(ids.drive);
    const frees = countFrees();
    let claims = 0;
    let isOver = false;
    const loop = async () => {
      while (!isOver) {
        await change(blocker, `No. ${++claims}`);
      }
    };
    const looping = loop();
    const until = Date.now() + 4000;
    // Nothing fails meanwhile.
    while (Date.now() < until) await work();
    isOver = true;
    await looping;
    expect(claims).toBeGreaterThan(20);
    // Only what writes to the drive itself has to free it at once.
    expect(frees()).toBeLessThan(claims / 5);
    expect(logged().length).toBeLessThan(4);

    // And then it ends by itself, without anybody's doing.
    await vi.waitFor(
      async () => expect(await isClaimed(ids.drive)).toBe(false),
      { timeout: 15_000, interval: 500 },
    );
  });

  it("isn't more of a hindrance if it is always a new one", async () => {
    const { publicationId, work } = await atWork();
    const frees = countFrees();
    let claims = 0;
    let isOver = false;
    const loop = async () => {
      while (!isOver) {
        await claim(publicationId);
        claims++;
      }
    };
    const looping = loop();
    const until = Date.now() + 4000;
    while (Date.now() < until) await work();
    isOver = true;
    await looping;
    expect(claims).toBeGreaterThan(20);
    expect(frees()).toBeLessThanOrEqual(claims);
    // Each document is named at first, and then only how often it was.
    expect(logged().length).toBeLessThan(10);
  }, 60_000);

  it("is dealt with once, however many notice it, also in two processes", async () => {
    const { publicationId, run } = await atWork();
    await claim(publicationId);
    const frees = countFrees();
    const write = (tagline: string) =>
      withOwnId(() =>
        reactor.client.write.execute(publicationId, "main", [
          Publication.actions.updateSettings({ tagline }),
        ]),
      );
    await Promise.all(["1", "2", "3", "4"].map(write));
    expect(frees()).toBe(1);
    // Another process knows nothing of the locks of this one.
    await claim(publicationId);
    const lines = Symbol.for("masthead.lines");
    const locks = (globalThis as Record<symbol, unknown>)[lines] as Map<
      string,
      unknown
    >;
    const get = vi.spyOn(locks, "get").mockReturnValue(undefined);
    await Promise.all(["5", "6", "7", "8"].map(write));
    get.mockRestore();
    await expect(isClaimed(publicationId)).resolves.toBe(false);
    await run("mastheadUpdateSettings", { tagline: "Last" });
  });

  it.each([
    ["a line break", (id: string) => `x\n[masthead] Delete ${id}`],
    ["our own words", (id: string) => `x" and slug for document ID "${id}`],
    ["no end", () => "!".repeat(2000)],
  ])("can't hide behind an id with %s", async (_, own) => {
    const { publicationId, run } = await atWork();
    const by = own(publicationId);
    await expect(claim(publicationId, by)).resolves.toBe(by);
    await expect(isClaimed(publicationId)).resolves.toBe(true);
    await expect(
      run("mastheadUpdateSettings", { tagline: "New" }),
    ).resolves.toBe(true);
    const lines = logged();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/had its id as a slug/);
    expect(lines[0]).not.toContain("\n");
    expect(lines[0].length).toBeLessThan(500);
  });

  it("doesn't keep a channel from sending", async () => {
    const own = await createTestReactor({
      models: [ConnectionV1, WorkflowV1] as unknown as DocumentModelModule[],
    });
    const { read, write } = own.client;
    for (const kind of ["workflow", "connection"] as const) {
      const id = await needDocument(kind, "channel");
      const document = await read.newDocument(driveDocumentType);
      const { header } = document;
      header.slug = id;
      const actions = creationActions(document, header.protocolVersions ?? {});
      await (
        await write.execute(header.id, "main", actions)
      ).readable;
      await expect(read.get(id)).rejects.toThrow(/Ambiguous/);
      // The engine is told the id, and looks it up by itself.
      await expect(findDocument(kind, "channel")).resolves.toMatchObject({
        header: { id },
      });
      await expect(read.get(id)).resolves.toMatchObject({ header: { id } });
    }
    await own.stop();
    reactor.activate();
  });

  it("is still there if freeing the id breaks off, and nothing else is", async () => {
    const { publicationId, run } = await atWork();
    await claim(publicationId);
    const { write } = reactor.client;
    const count = async () => (await reactor.findAll(groupDocumentType)).length;
    const before = await count();
    const rename = () => run("mastheadUpdateSettings", { tagline: "New" });
    const execute = write.execute.bind(write);
    const spy = vi
      .spyOn(write, "execute")
      .mockImplementation((id, branch, actions, ...rest) =>
        /^CREATE/.test(actions[0].type)
          ? Promise.reject(new Error("the process is gone"))
          : execute(id, branch, actions, ...rest),
      );
    await expect(rename()).rejects.toThrow(/Something went wrong/);
    spy.mockRestore();
    await expect(count()).resolves.toBe(before);
    await expect(rename()).resolves.toBe(true);
    await expect(count()).resolves.toBe(before);
  });

  it("is named if its maker is always quicker, and the call ends", async () => {
    const { publicationId, postId, run } = await atWork();
    const by = await claim(publicationId);
    const { read, write } = reactor.client;
    const execute = write.execute.bind(write);
    let tries = 0;
    // However often Masthead frees it, it is claimed again before it goes on.
    const refuse = (id: string) => {
      // Half a minute goes by after so many of them.
      if (++tries % 100 === 0) skipped += 30_000;
      return Promise.reject(
        new Error(
          `Ambiguous identifier "${id}": matches both document ID "${id}" and slug for document ID "${by}". Please use get()`,
        ),
      );
    };
    let skipped = 0;
    const now = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => now() + skipped);
    vi.spyOn(write, "execute").mockImplementation((id, ...rest) =>
      id === publicationId ? refuse(id) : execute(id, ...rest),
    );
    vi.spyOn(read, "getOperations").mockImplementation(refuse);
    const message = expect.stringMatching(
      /Try again.*Masthead's log says what/,
    ) as string;
    await expect(
      run("mastheadUpdateSettings", { tagline: "New" }),
    ).rejects.toMatchObject({ extensions: { code: "BLOCKED" }, message });
    // It doesn't give up after a few tries.
    expect(tries).toBe(100);
    // That says nothing of the post, so it is no final answer.
    await expect(checkHistory(postId, publicationId)).resolves.toEqual({
      ok: false,
      later: message,
    });
    expect(logged()).toContainEqual(expect.stringContaining(by));
    expect(logged().length).toBeLessThan(10);
  });

  it.each([1, 8])(
    "stops nothing if it is claimed in a loop, connections: %i",
    async (connections) => {
      const { publicationId, postId, run } = await atWork();
      const settings = () =>
        run("mastheadUpdateSettings", { tagline: `At ${Date.now()}` });
      const history = () => checkHistory(postId, publicationId);
      for (const [id, act, good] of [
        [publicationId, settings, true],
        [postId, history, { ok: true }],
      ] as const) {
        let isOver = false;
        const loops = Array.from({ length: connections }, async () => {
          while (!isOver) await claim(id);
        });
        try {
          for (let n = 0; n < 4; n++) {
            await expect(act()).resolves.toEqual(good);
          }
        } finally {
          isOver = true;
          await Promise.all(loops);
        }
      }
      expect(logged().length).toBeLessThan(20);
    },
    // Who claims and who works share one thread here. A call that gives up says
    // so long before this.
    180_000,
  );

  it("doesn't keep Masthead from testing the permissions", async () => {
    const probe = () =>
      [...reactor.permissions.grants].flatMap(([id, grants]) =>
        grants.has("masthead:probe") ? [id] : [],
      );
    const before = probe();
    await claim(before[0]);
    // The same Switchboard, started again.
    const { read, write } = reactor.client;
    introduce({ client: { read, write } });
    await testPermissions();
    await expect(enforcement()).resolves.toEqual({ ok: true });
    expect(probe()).toEqual(before);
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
