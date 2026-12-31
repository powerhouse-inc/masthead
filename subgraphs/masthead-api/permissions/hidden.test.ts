/**
 * What Masthead does while the reactor can't find some of its documents, as when
 * it reads them in again: nothing may be deleted or replaced because of that.
 */
import { PGlite } from "@electric-sql/pglite";
import {
  ConnectionV1,
  WorkflowV1,
} from "@powerhousedao/workflow/document-models";
import type { DocumentModelModule } from "document-model";
import type { MockInstance } from "vitest";
import { Post } from "../../../document-models/post/index.js";
import { note, takenBy } from "../claims.js";
import {
  deleteDocument,
  findDocument,
  hasDocuments,
  needDocument,
} from "../engine/documents.js";
import { knownDrive } from "../engine/drive.js";
import { postTables } from "../post-tables.js";
import { start } from "../start.js";
import { PEOPLE, refusal, testDatabase } from "../testing.js";
import {
  ENFORCES,
  createTestReactor,
  type TestReactor,
} from "../testing-reactor.js";
import { checkHistory } from "./audit.js";
import { findPublication, groupsIn } from "./find.js";
import { POLICIES } from "./policy.js";

// Some tests start a Switchboard of their own.
vi.setConfig({ testTimeout: 60_000 });

const { admin: ada, author: bo } = PEOPLE;

let database: PGlite;
let reactor: TestReactor;
let log: MockInstance<typeof console.error>;
beforeAll(async () => {
  database = new PGlite();
  reactor = await createTestReactor({
    database,
    models: [ConnectionV1, WorkflowV1] as unknown as DocumentModelModule[],
  });
});
afterAll(() => reactor.stop());
beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());
const logged = () =>
  log.mock.calls
    .map(([line]) => String(line))
    .filter((line) => line.includes("[masthead]"));

const rename = (from: string, to: string) =>
  database.query(
    `update reactor."DocumentSnapshot" set "documentId" = $2 where "documentId" = $1`,
    [from, to],
  );
/** Runs the task while nothing that reads can find the documents. */
async function without<T>(ids: string[], task: () => Promise<T>): Promise<T> {
  for (const id of ids) await rename(id, `hidden ${id}`);
  try {
    for (const id of ids) {
      await expect(reactor.client.read.get(id)).rejects.toThrow(/not found/);
    }
    return await task();
  } finally {
    for (const id of ids) await rename(`hidden ${id}`, id);
  }
}
const isThere = async (id: string) =>
  (await reactor.client.read.getMany([id])).length > 0;
/** The types of all actions that Masthead has sent, but for its own tests. */
function sent() {
  const { write } = reactor.client;
  const execute = vi.spyOn(write, "execute");
  const remove = vi.spyOn(write, "deleteDocument");
  const batch = vi.spyOn(write, "executeBatch");
  return () => [
    ...execute.mock.calls.flatMap(([, , actions]) =>
      actions.map(({ type }) => type),
    ),
    ...remove.mock.calls.map(() => "DELETE_DOCUMENT"),
    ...batch.mock.calls.map(() => "a new document"),
  ];
}

describe("a finished publication", () => {
  const PARTS = [
    ...(ENFORCES ? ["admins", "editors", "authors"] : []),
    ...["publication", "drive"],
  ];

  it.each([...PARTS.map((part) => ({ hidden: [part] })), { hidden: PARTS }])(
    "loses nothing while $hidden can't be found",
    async ({ hidden }) => {
      const origin = crypto.randomUUID();
      const made = await reactor.create(ada, { origin });
      const publication = await findPublication(made.driveId);
      const ids: Record<string, string> = {
        ...groupsIn(publication!),
        publication: made.publicationId,
        drive: made.driveId,
      };
      const actions = sent();
      await without(
        hidden.map((part) => ids[part]),
        async () => {
          await expect(reactor.create(ada, { origin })).resolves.toEqual(made);
          await start();
        },
      );
      expect(actions()).toEqual([]);
      for (const id of Object.values(ids).filter(Boolean)) {
        await expect(isThere(id)).resolves.toBe(true);
      }
      await expect(reactor.create(ada, { origin })).resolves.toEqual(made);
      await expect(
        reactor.run(
          "mastheadUpdateSettings",
          { driveId: made.driveId, name: "New" },
          ada,
        ),
      ).resolves.toBe(true);
    },
  );
});

describe("a channel's connection", () => {
  const LATER = refusal("NOT_NOW", /Try again.*Masthead's log says which/);

  it.each(["itself", "its drive"])(
    "is kept while %s can't be found",
    async (what) => {
      const channel = crypto.randomUUID();
      const id = await needDocument("connection", channel);
      const drive = (await knownDrive())!;
      const before = vi.fn(() => Promise.resolve());
      const actions = sent();
      await without([what === "itself" ? id : drive], async () => {
        await expect(
          needDocument("connection", channel, before),
        ).rejects.toMatchObject(LATER);
        if (what === "its drive") return;
        // Otherwise nobody would find it again, with its secrets.
        await expect(
          deleteDocument("connection", channel, before),
        ).rejects.toMatchObject(LATER);
      });
      expect(before).not.toHaveBeenCalled();
      expect(actions()).toEqual([]);
      expect(logged()).toContainEqual(
        expect.stringContaining(what === "itself" ? id : drive),
      );
      await expect(needDocument("connection", channel)).resolves.toBe(id);
      await deleteDocument("connection", channel, before);
      expect(before).toHaveBeenCalledExactlyOnceWith(id);
      await expect(isThere(id)).resolves.toBe(false);
    },
  );

  it("isn't replaced if somebody has changed it past Masthead", async () => {
    const channel = crypto.randomUUID();
    const id = await needDocument("workflow", channel);
    const { permissions, key } = reactor;
    await permissions.setDocumentOwner(id, ada);
    await expect(needDocument("workflow", channel)).rejects.toMatchObject(
      refusal("CHANGED", /disconnect the channel.*connect it again/i),
    );
    await expect(isThere(id)).resolves.toBe(true);
    await permissions.setDocumentOwner(id, key);
    await expect(needDocument("workflow", channel)).resolves.toBe(id);
  });

  it("is made anew if it was deleted, or if its creation or deletion broke off", async () => {
    const { client } = reactor;
    const channel = crypto.randomUUID();
    const first = await needDocument("workflow", channel);
    await (
      await client.write.deleteDocument(first)
    ).readable;
    const second = await needDocument("workflow", channel);
    expect(second).not.toBe(first);

    for (const name of ["executeBatch", "addRelationship"] as const) {
      const other = crypto.randomUUID();
      vi.spyOn(client.write, name).mockRejectedValueOnce(new Error("stopped"));
      await expect(needDocument("workflow", other)).rejects.toThrow("stopped");
      const id = await needDocument("workflow", other);
      await expect(findDocument("workflow", other)).resolves.toMatchObject({
        header: { id },
      });
    }

    for (const name of ["deleteDocument", "execute"] as const) {
      vi.spyOn(client.write, name).mockRejectedValueOnce(new Error("stopped"));
      await deleteDocument("workflow", channel).catch(() => undefined);
      if (await hasDocuments(channel)) break;
    }
    vi.restoreAllMocks();
    const third = await needDocument("workflow", channel);
    expect(third).not.toBe(second);
    await expect(isThere(second)).resolves.toBe(false);
    await expect(isThere(third)).resolves.toBe(true);
  });
});

it.runIf(ENFORCES)(
  "doesn't end the look for earlier policies while one can't be found",
  async () => {
    const { post } = await reactor.newsroom();
    const postId = await post(bo);
    const type = "masthead/post";
    const [today] = POLICIES[type];
    const isDone = () =>
      [...reactor.permissions.grants.values()].some((grants) =>
        [...grants.keys()].some((name) =>
          name.startsWith("masthead:policies:"),
        ),
      );
    POLICIES[type] = [
      (key, groups) => {
        const { version, grants } = today(key, groups);
        return { version, grants: grants.toReversed() };
      },
      today,
    ];
    try {
      await without([postId], start);
      expect(isDone()).toBe(false);
      expect(logged()).toContainEqual(expect.stringContaining(postId));
      await start();
      expect(isDone()).toBe(true);
      const { state } = await reactor.readPost(postId);
      expect(state.auth.grants.at(-1)?.id).toBe("server");
    } finally {
      POLICIES[type] = [today];
    }
  },
);

describe("whether a post may be published", () => {
  const ok = { ok: true };
  const LATER = expect.objectContaining({
    ok: false,
    later: expect.stringMatching(/minute/) as string,
  }) as object;

  it.each([
    ...["post", "publication", "drive"],
    ...(ENFORCES ? ["admins", "authors"] : []),
  ])("is told later while its %s can't be found", async (what) => {
    const { driveId, publicationId, groups, post } = await reactor.newsroom();
    const postId = await post(bo);
    const ids: Record<string, string> = {
      ...groups,
      ...{ post: postId, publication: publicationId, drive: driveId },
    };
    const check = () => checkHistory(postId, publicationId);
    await expect(check()).resolves.toEqual(ok);
    await without([ids[what]], async () => {
      await expect(check()).resolves.toEqual(LATER);
    });
    await expect(check()).resolves.toEqual(ok);
  });

  it.runIf(ENFORCES)(
    "is told later if it went missing in the middle, or can't be read",
    async () => {
      const { publicationId, groups, post } = await reactor.newsroom();
      const postId = await post(bo);
      const { read } = reactor.client;
      const check = () => checkHistory(postId, publicationId);
      // Found at first, and then a group goes missing for a while.
      const getMany = read.getMany.bind(read);
      let looks = 0;
      const gap = vi
        .spyOn(read, "getMany")
        .mockImplementation((ids, ...rest) => {
          const isGap = ids.includes(groups.authors) && ++looks > 1;
          return getMany(isGap ? [] : ids, ...rest);
        });
      await expect(check()).resolves.toEqual(LATER);
      expect(looks).toBeGreaterThan(1);
      gap.mockRestore();

      const broken = vi
        .spyOn(read, "getOperations")
        .mockRejectedValue(new Error("the database is gone"));
      await expect(check()).resolves.toEqual(LATER);
      expect(logged()).toContainEqual(
        expect.stringMatching(new RegExp(`${postId}.*database is gone`)),
      );
      broken.mockRestore();

      // For a moment, its id has led to somebody else's log.
      const getOperations = read.getOperations.bind(read);
      const other = vi
        .spyOn(read, "getOperations")
        .mockImplementation((_, ...rest) =>
          getOperations(groups.admins, ...rest),
        );
      await expect(check()).resolves.toEqual(LATER);
      other.mockRestore();
      await expect(check()).resolves.toEqual(ok);
    },
  );

  it("isn't mistaken for a no by whoever only looks at the reason", async () => {
    const answer = await checkHistory("never-made", "never-made");
    expect(answer).toEqual({
      ok: false,
      reason: expect.stringMatching(/doesn't exist/) as string,
    });
    if (answer.ok) return;
    // @ts-expect-error: it has to be told apart from "later" first.
    expect(answer.reason).toBeDefined();
  });
});

describe("a post", () => {
  it("keeps its time and its address while it can't be found", async () => {
    const { publicationId, post } = await reactor.newsroom();
    const [one, other] = [await post(bo), await post(bo)];
    const db = await postTables({ relationalDb: testDatabase });
    const claim = { publicationId, kind: "slug", value: "news" } as const;
    await note(db, { ...claim, postId: one });
    const rows = () =>
      db
        .selectFrom("claims")
        .select("post_id")
        .where("publication_id", "=", publicationId)
        .execute();
    await without([one], async () => {
      await expect(
        takenBy(db, { ...claim, postId: other }),
      ).rejects.toMatchObject(refusal("NOT_NOW", /Try again/));
    });
    await expect(rows()).resolves.toEqual([{ post_id: one }]);
    // It never got the address, and says so.
    await expect(takenBy(db, { ...claim, postId: other })).resolves.toBe(
      undefined,
    );
    await expect(rows()).resolves.toEqual([]);
  });

  it("keeps them while it is shown as it was before", async () => {
    const { publicationId, post } = await reactor.newsroom();
    const [one, other] = [await post(bo), await post(bo)];
    const old = await reactor.readPost(one);
    const at = new Date(Date.now() + 1000).toISOString();
    const { editContent } = Post.actions;
    const news = editContent({ slug: "news", by: { id: bo }, at });
    await reactor.play(one, { ...news, timestampUtcMs: at });
    const db = await postTables({ relationalDb: testDatabase });
    const claim = { publicationId, kind: "slug", value: "news" } as const;
    await note(db, { ...claim, postId: one });
    const take = () => takenBy(db, { ...claim, postId: other });
    await expect(take()).resolves.toBe(one);
    const { read } = reactor.client;
    const late = vi.spyOn(read, "getMany").mockResolvedValue([old] as never);
    await expect(take()).rejects.toMatchObject(refusal("NOT_NOW", /Try again/));
    late.mockRestore();
    await expect(take()).resolves.toBe(one);
  });

  it("that is gone keeps them from nobody", async () => {
    const { publicationId, post } = await reactor.newsroom();
    const [one, other] = [await post(bo), await post(bo)];
    const db = await postTables({ relationalDb: testDatabase });
    const claim = { publicationId, kind: "slug", value: "news" } as const;
    await note(db, { ...claim, postId: one });
    await note(db, { ...claim, postId: "never-made" });
    await (
      await reactor.client.write.deleteDocument(one)
    ).readable;
    await expect(takenBy(db, { ...claim, postId: other })).resolves.toBe(
      undefined,
    );
  });
});
