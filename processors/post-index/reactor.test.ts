/** The index in the host that runs it, on a real reactor. */
import type { IProcessorHostModule } from "@powerhousedao/reactor-browser";
import type { OperationWithContext } from "document-model";
import { ReactorClientBuilder } from "@powerhousedao/reactor";
import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Post } from "../../document-models/post/index.js";
import { fingerprint } from "../../document-models/post/fingerprint.js";
import { testPermissions } from "../../subgraphs/masthead-api/permissions/enforcement.js";
import { findPublication } from "../../subgraphs/masthead-api/permissions/find.js";
import { systemDrive } from "../../subgraphs/masthead-api/permissions/system-drive.js";
import { driveDocumentType } from "@powerhousedao/shared/document-drive";
import {
  idOf,
  makeDocument,
} from "../../subgraphs/masthead-api/permissions/create.js";
import { drivePolicy } from "../../subgraphs/masthead-api/permissions/policy.js";
import { introduce } from "../../subgraphs/masthead-api/permissions/switchboard.js";
import { PEOPLE } from "../../subgraphs/masthead-api/testing.js";
import {
  createTestReactor,
  SWITCHBOARD_WALLET,
  type Newsroom,
  type TestReactor,
} from "../../subgraphs/masthead-api/testing-reactor.js";
import { createDatabase } from "./testing-database.js";
import { postIndexFactoryBuilder, stopHealing } from "./factory.js";
import { PostIndex } from "./processor.js";
import {
  duePosts,
  lastSweep,
  publicationOfDrive,
  slotTaken,
  slugTaken,
} from "./queries.js";
import type { DB } from "./schema.js";

type Built = Awaited<ReturnType<ReactorClientBuilder["buildModule"]>>;

const SLOT = new Date(Date.now() + 60 * 60_000).toISOString();
const LATER = new Date(Date.now() + 2 * 60 * 60_000).toISOString();

let reactor: TestReactor;
let built: Built;
let room: Newsroom;
let database: ReturnType<typeof createDatabase>;
/** Every operation that the processor was given. */
const delivered: OperationWithContext[] = [];

beforeAll(async () => {
  // The first module built is the Switchboard's own, with its processors.
  const spy = vi.spyOn(ReactorClientBuilder.prototype, "buildModule");
  reactor = await createTestReactor();
  built = (await spy.mock.results[0].value) as Built;
  spy.mockRestore();
  room = await reactor.newsroom();
  database = createDatabase();
});

afterAll(async () => {
  await stopHealing();
  await reactor.stop();
  await database.destroy();
});

/** As the host does it for an installed package. */
async function register(replayState?: "collapse") {
  const inner = built.reactorModule!;
  const module = {
    relationalDb: database,
    host: { key: reactor.key, address: SWITCHBOARD_WALLET },
    client: built.client,
    getReadModel: (name: string) =>
      name === "document-view" ? inner.documentView : inner.documentIndexer,
  } as unknown as IProcessorHostModule;
  const factory = postIndexFactoryBuilder(module);
  await inner.processorManager.registerFactory("masthead", async (header) => {
    const records = await factory(header, "switchboard");
    for (const record of records) {
      if (replayState) record.replayState = replayState;
      const deliver = record.processor.onOperations.bind(record.processor);
      record.processor.onOperations = (operations) => {
        delivered.push(...operations);
        return deliver(operations);
      };
    }
    return records;
  });
  return inner.processorManager;
}

const index = () => database.queryNamespace<DB>(PostIndex.getNamespace("any"));
const rows = () =>
  index().selectFrom("posts").selectAll().orderBy("id").execute();
const row = async (id: string) => (await rows()).find((one) => one.id === id);

/** A post by the author with a slug, a main place and a slot. */
async function scheduled(slug: string, slotAt: string) {
  const id = await room.post(PEOPLE.author);
  const by = { id: PEOPLE.author };
  const at = new Date().toISOString();
  await reactor.play(
    id,
    Post.actions.editContent({ body: "Text.", slug, by, at }),
    Post.actions.setDestinations({
      destinations: [{ channelId: "blog", role: "MAIN", delayMinutes: 0 }],
      by,
      at,
    }),
    Post.actions.schedule({ slotAt, by, at }),
  );
  return id;
}

/** The processor's own tables, to write to. */
const PostIndexStore = () =>
  database.createNamespace<DB>(PostIndex.getNamespace("any"));

async function approve(id: string) {
  const at = () => new Date().toISOString();
  await reactor.play(
    id,
    () => Post.actions.submit({ by: { id: PEOPLE.author }, at: at() }),
    (post) =>
      Post.actions.review({
        id: crypto.randomUUID(),
        verdict: "APPROVE",
        contentHash: fingerprint(post),
        rules: {
          requiredApprovals: 1,
          allowSelfApproval: false,
          reviewers: [PEOPLE.editor],
        },
        by: { id: PEOPLE.editor },
        at: at(),
      }),
  );
}

/** A stranger's post in their own drive that says it is the publication's. */
async function plant(driveId: string) {
  const stranger = await reactor.person(PEOPLE.stranger);
  const theirs = await reactor.addDrive(PEOPLE.stranger);
  const at = new Date().toISOString();
  const by = { id: PEOPLE.stranger };
  const document = Post.utils.createDocument();
  const created = await stranger.client.write.create(document);
  await created.readable;
  const id = created.documentId;
  const set = await stranger.attempt(id, [
    Post.actions.setUp({
      publicationId: room.publicationId,
      driveId: driveId || theirs,
      title: "Planted",
      status: "DRAFT",
      by,
      at,
    }),
    Post.actions.editContent({ slug: "planted", by, at }),
    Post.actions.schedule({ slotAt: SLOT, by, at }),
  ]);
  expect(set).toBe("applied");
  const linked = await stranger.client.write.addRelationship(
    theirs,
    id,
    "child",
  );
  await linked.readable;
  return { id, theirs };
}

describe("PostIndex on a reactor", () => {
  it("indexes what is there, and follows what comes", async () => {
    const before = await scheduled("before", SLOT);
    await approve(before);
    await plant("");
    await plant(room.driveId);

    // What is there comes from the marks: the host reads no backlog for it,
    // which would hold strangers' documents too.
    const manager = await register();
    await vi.waitFor(async () => {
      expect((await rows()).map(({ id }) => id)).toEqual([before]);
    });
    expect(manager.getAll().map(({ driveId }) => driveId)).toEqual([
      await systemDrive(),
    ]);
    expect(await publicationOfDrive(index(), room.driveId)).toBe(
      room.publicationId,
    );
    expect(await findPublication(room.driveId)).toBeDefined();
    expect(
      delivered.filter(({ context }) => context.documentId === before),
    ).toEqual([]);

    const live = await scheduled("live", LATER);
    await vi.waitFor(async () => {
      expect(await row(live)).toMatchObject({
        status: "DRAFT",
        schedule_at: LATER,
        slug: "live",
        author_id: PEOPLE.author,
      });
    });
    await plant(room.driveId);
    await approve(live);
    await vi.waitFor(async () => {
      expect((await row(live))?.next_look_at).toBe(LATER);
    });
    expect((await duePosts(index(), LATER, 10)).map(({ id }) => id)).toEqual([
      before,
      live,
    ]);
    expect(await slotTaken(index(), room.publicationId, SLOT, before)).toBe(
      false,
    );
    expect(await slugTaken(index(), room.publicationId, "planted")).toBe(false);

    // Everything again, from the start.
    const all = await rows();
    const [processor] = manager.getAll();
    await manager.rerun(processor.processorId, { clear: true, fromOrdinal: 0 });
    await vi.waitFor(async () => {
      expect(await rows()).toEqual(all);
    });
    await manager.rerun(processor.processorId, {
      clear: false,
      // As far back as it goes: where it started.
      fromOrdinal: (processor as unknown as { floor: number }).floor,
    });
    await vi.waitFor(async () => {
      expect(await rows()).toEqual(all);
    });

    const deleted = await built.client.write.deleteDocument(live);
    await deleted.readable;
    await vi.waitFor(async () => {
      expect((await rows()).map(({ id }) => id)).toEqual([before]);
    });
  });

  // What a catch-up after a restart meets: a post that was made but not yet
  // seen in its drive, with other things put in that drive since.
  it.each([
    ["collapse", false],
    [undefined, true],
  ] as const)(
    "replayed as %s, finds a post again that waits for its place: %s",
    async (mode, found) => {
      const manager = built.reactorModule!.processorManager;
      await manager.unregisterFactory("masthead");
      delivered.length = 0;
      await register(mode);

      const first = await room.post(PEOPLE.author);
      const second = await room.post(PEOPLE.author);
      const linkOf = (id: string) =>
        delivered.find(
          ({ operation }) =>
            operation.action.type === "ADD_RELATIONSHIP" &&
            (operation.action.input as { targetId: string }).targetId === id,
        );
      // Both posts are in the drive before anything is replayed.
      await vi.waitFor(
        async () => {
          expect(linkOf(second)).toBeDefined();
          expect(await row(first)).toBeDefined();
        },
        { timeout: 15_000 },
      );
      const link = linkOf(first)!;

      const [processor] = manager.getAll();
      await vi.waitFor(
        () =>
          expect(
            manager.get(processor.processorId)?.lastOrdinal,
          ).toBeGreaterThan(linkOf(second)!.context.ordinal),
        { timeout: 15_000 },
      );
      // As if the processor had stopped just before the link.
      await PostIndexStore().then((store) =>
        store.deleteFrom("posts").where("id", "=", first).execute(),
      );
      delivered.length = 0;
      await manager.rerun(processor.processorId, {
        clear: false,
        fromOrdinal: link.context.ordinal - 1,
      });
      await vi.waitFor(() => expect(delivered.length).toBeGreaterThan(0));
      await vi.waitFor(() =>
        expect(manager.get(processor.processorId)?.lastOrdinal).toBeGreaterThan(
          link.context.ordinal,
        ),
      );
      await processor.record.processor.onOperations([]);

      expect((await row(first)) !== undefined).toBe(found);
    },
  );
});

describe("PostIndex on a Switchboard that starts for the first time", () => {
  it("starts with the API's drive, once that is made", async () => {
    await reactor.stop();
    await database.destroy();
    database = createDatabase();
    const spy = vi.spyOn(ReactorClientBuilder.prototype, "buildModule");
    reactor = await createTestReactor({ isTested: false });
    built = (await spy.mock.results[0].value) as Built;
    spy.mockRestore();
    const manager = await register();
    expect(manager.getAll()).toEqual([]);

    await testPermissions();
    room = await reactor.newsroom();
    const id = await room.post(PEOPLE.author);

    await vi.waitFor(async () => {
      expect((await rows()).map((one) => one.id)).toEqual([id]);
    });
    expect(manager.getAll().map(({ driveId }) => driveId)).toEqual([
      await systemDrive(),
    ]);
  });

  it("goes on after a failed lookup, and sweeps all that is marked", async () => {
    const [{ record }] = built.reactorModule!.processorManager.getAll();
    const processor = record.processor as PostIndex;
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(
      reactor.permissions,
      "getDocumentProtection",
    ).mockRejectedValueOnce(new Error("Connection terminated unexpectedly"));

    const id = await room.post(PEOPLE.author);
    await vi.waitFor(async () => expect(await row(id)).toBeDefined(), {
      timeout: 15_000,
    });
    // Also groups, drives and the probes of the start have the mark.
    await processor.sweep();
    await processor.sweep();

    expect(await lastSweep(index())).toBeDefined();
    expect(built.reactorModule!.processorManager.getAll()[0].status).toBe(
      "active",
    );
    vi.restoreAllMocks();
  });

  it("makes nothing and runs nothing for other people's drives", async () => {
    const manager = built.reactorModule!.processorManager;
    const schemas = async () => {
      const { rows: found } = await sql<{ n: string }>`
        select count(*) as n from information_schema.schemata`.execute(
        database,
      );
      return Number(found[0].n);
    };
    const before = await schemas();

    for (let n = 0; n < 5; n++) await reactor.addDrive(PEOPLE.stranger);

    expect(await schemas()).toBe(before);
    expect(manager.getAll()).toHaveLength(1);
  });

  it("has one processor, whatever drives look like the API's", async () => {
    const manager = built.reactorModule!.processorManager;
    for (let n = 0; n < 3; n++) {
      const origin = {
        nonce: crypto.randomUUID(),
        createdAtUtcIso: new Date().toISOString(),
      };
      await makeDocument({
        origin,
        type: driveDocumentType,
        policy: drivePolicy(reactor.key),
        global: { name: "masthead-system", icon: null, nodes: [] },
        driveId: await idOf(driveDocumentType, origin),
      });
    }
    const noted = [await systemDrive()];
    expect(manager.getAll().map(({ driveId }) => driveId)).toEqual(noted);

    // A restart: the processors are loaded before the API.
    await manager.unregisterFactory("masthead");
    introduce({ authorization: undefined, permissions: undefined });
    await register();

    expect(manager.getAll().map(({ driveId }) => driveId)).toEqual(noted);
    reactor.activate();
  });
});
