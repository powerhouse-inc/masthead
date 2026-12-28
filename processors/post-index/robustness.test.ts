/** What goes wrong around the index, and that it comes right again. */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  introduce,
  publicKeyOf,
} from "../../subgraphs/masthead-api/permissions/switchboard.js";
import { postIndexFactoryBuilder } from "./factory.js";
import { Post } from "../../document-models/post/index.js";
import type { PostIndex } from "./processor.js";
import {
  lastSweep,
  lookAgain,
  missingSince,
  publicationOfDrive,
} from "./queries.js";
import { createDatabase } from "./testing-database.js";
import {
  apply,
  createIndex,
  KEY,
  newPost,
  newPublication,
  scheduled,
} from "./testing.js";

type Made = Awaited<ReturnType<typeof createIndex>>;
const made: Made[] = [];

async function start(options?: Parameters<typeof createIndex>[0]) {
  const index = await createIndex(options);
  made.push(index);
  return index;
}

afterEach(async () => {
  vi.restoreAllMocks();
  for (const index of made.splice(0)) {
    await index.processor.onDisconnect();
    await index.db.destroy();
  }
});

const SLOT = "2027-01-04T09:00:00.000Z";
const ids = async (index: Made) => (await index.posts()).map(({ id }) => id);
/** A sweep from now on: one that runs already may have made its list. */
const sweepAfresh = async (index: Made) => {
  await index.processor.sweep();
  await index.processor.sweep();
};
const waiting = (index: Made, table: "unplaced" | "again") =>
  index.store.selectFrom(table).select("id").execute();
const sleep = (ms: number) => new Promise((go) => setTimeout(go, ms));

/** A post that is made and linked, and whose operation hasn't arrived. */
async function prepare(index: Made, id: string) {
  index.documents.set(id, newPost(id));
  index.links.add(`drive-1>${id}`);
  await index.close(id);
}

describe("a failing query", () => {
  it("is tried again", async () => {
    const index = await start();
    const link = vi.spyOn(index.reactor.relations, "hasRelationship");
    link.mockRejectedValueOnce(new Error("Connection terminated"));

    await index.add(newPost("post-1"));

    expect(await ids(index)).toEqual(["post-1"]);
  });

  it("that goes on failing is noted, logged once, and made good", async () => {
    const index = await start();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const link = vi.spyOn(index.reactor.relations, "hasRelationship");
    link.mockRejectedValue(new TypeError("x is not a function"));

    for (const id of ["post-1", "post-2", "post-3"]) {
      await expect(index.add(newPost(id))).resolves.toBeUndefined();
    }

    expect(await ids(index)).toEqual([]);
    expect(await waiting(index, "again")).toHaveLength(3);
    const said = log.mock.calls.filter(([line]) =>
      String(line).includes("x is not a function"),
    );
    expect(said).toHaveLength(1);

    link.mockRestore();
    await vi.waitFor(async () => expect(await ids(index)).toHaveLength(3));
    await vi.waitFor(async () =>
      expect(await waiting(index, "again")).toEqual([]),
    );
  });

  it("doesn't get lost if it can't even be noted", async () => {
    const index = await start();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await prepare(index, "post-1");
    const writes = vi
      .spyOn(index.store, "insertInto")
      .mockImplementation(() => {
        throw new Error("The database is gone");
      });

    await expect(
      index.processor.onOperations([index.created("post-1")]),
    ).resolves.toBeUndefined();
    writes.mockRestore();

    await vi.waitFor(async () => expect(await ids(index)).toEqual(["post-1"]));
  });

  it("doesn't end the catching up", async () => {
    const index = await start({ isSignedIn: false });
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (let n = 0; n < 5; n++) await prepare(index, `post-${n}`);
    vi.spyOn(index.permissions, "getUserDocuments").mockRejectedValueOnce(
      new Error("Connection terminated"),
    );
    vi.spyOn(index.permissions, "getDocumentProtection").mockRejectedValueOnce(
      new Error("Connection terminated"),
    );

    index.introduceAll();

    await vi.waitFor(async () => expect(await ids(index)).toHaveLength(5));
  });
});

describe("the API introducing itself during a replay", () => {
  it("loses no post", { timeout: 120_000 }, async () => {
    for (let run = 0; run < 3; run++) {
      const index = await start({ isSignedIn: false, late: true });
      const posts = Array.from({ length: 100 }, (_, n) => `post-${n}`);
      for (const id of posts) await prepare(index, id);

      const delivered = posts.map((id) =>
        index.processor.onOperations([index.created(id)]),
      );
      await sleep(20 + run * 30);
      index.introduceAll();
      await Promise.all(delivered);

      await vi.waitFor(async () => expect(await ids(index)).toHaveLength(100), {
        timeout: 10_000,
      });
    }
  });
});

describe("a view that lags", () => {
  const stale = async (index: Made) => {
    await index.add(newPost("post-1"));
    const before = index.documents.get("post-1")!;
    await index.change("post-1", scheduled(SLOT));
    const after = index.documents.get("post-1")!;
    // The processor was called although the view still held the old state.
    index.documents.set("post-1", before);
    await index.processor.onOperations([index.created("post-1")]);
    index.documents.set("post-1", after);
    expect((await index.posts())[0].schedule_at).toBeNull();
  };
  const schedule = async (index: Made) => (await index.posts())[0].schedule_at;

  it("is made good by a sweep", async () => {
    const index = await start();
    await stale(index);

    await sweepAfresh(index);

    expect(await schedule(index)).toBe(SLOT);
  });

  it("is made good without anybody asking", async () => {
    const index = await start({ sweepEvery: 30 });
    await stale(index);

    await vi.waitFor(async () => expect(await schedule(index)).toBe(SLOT));
  });
});

describe("a sweep", () => {
  it("brings missing rows and takes left over ones", async () => {
    const index = await start();
    await index.add(newPublication("pub-1", "drive-1"));
    await index.add(newPost("post-1"));
    await index.add(newPost("post-2"));
    await index.store.deleteFrom("posts").where("id", "=", "post-1").execute();
    await index.store.deleteFrom("publications").execute();
    index.gone.add("post-2");

    await sweepAfresh(index);

    expect(await ids(index)).toEqual(["post-1"]);
    expect(
      await index.store.selectFrom("publications").select("id").execute(),
    ).toEqual([{ id: "pub-1" }]);
  });

  it("writes nothing when nothing differs", async () => {
    const index = await start();
    await index.add(newPost("post-1"));
    await sweepAfresh(index);
    const writes = vi.spyOn(index.store, "insertInto");

    await index.processor.sweep();

    // Only when it ended.
    expect(writes.mock.calls.map(([table]) => table)).toEqual(["notes"]);
  });

  it("says when the last full one ended", async () => {
    const index = await start({ isSignedIn: false });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await lastSweep(index.store)).toBeUndefined();

    const from = Date.now();
    index.introduceAll();
    await vi.waitFor(async () =>
      expect(await lastSweep(index.store)).toBeDefined(),
    );
    const first = (await lastSweep(index.store))!;
    expect(first.getTime()).toBeGreaterThanOrEqual(from);

    // One that couldn't look at everything doesn't count.
    await index.add(newPost("post-1"));
    vi.spyOn(index.reactor.documents, "getMany").mockRejectedValue(
      new Error("The database is gone"),
    );
    await sleep(5);
    await sweepAfresh(index);
    expect(await lastSweep(index.store)).toEqual(first);
  });

  it("isn't run twice at once, and ends with the processor", async () => {
    const index = await start({ sweepEvery: 10 });
    await index.add(newPost("post-1"));
    const one = index.processor.sweep();
    expect(index.processor.sweep()).toBe(one);
    await one;

    await index.processor.onDisconnect();
    const reads = vi.spyOn(index.permissions, "getUserDocuments");
    await sleep(50);

    expect(reads).not.toHaveBeenCalled();
  });
});

describe("before the permissions are known", () => {
  it("loads nothing, and nothing of a stranger's afterwards", async () => {
    const index = await start({ isSignedIn: false });
    const read = vi.spyOn(index.reactor.documents, "getMany");
    for (let n = 0; n < 20; n++) {
      await index.add(newPost(`planted-${n}`), { marked: false });
    }

    index.introduceAll();
    await vi.waitFor(async () =>
      expect(await lastSweep(index.store)).toBeDefined(),
    );

    expect(read).not.toHaveBeenCalled();
    expect(await ids(index)).toEqual([]);
  });
});

describe("unplaced", () => {
  it("stays empty once the permissions are known", async () => {
    const index = await start();
    // The sweep of the start is over.
    await sweepAfresh(index);
    const read = vi.spyOn(index.reactor.documents, "getMany");
    const writes = vi.spyOn(index.store, "insertInto");

    for (let n = 0; n < 200; n++) {
      const id = `planted-${n}`;
      await index.add(newPost(id), { marked: false, parent: null });
    }

    expect(await waiting(index, "unplaced")).toEqual([]);
    // A stranger's operation reads no document and writes nothing.
    expect(read).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
  });

  it("is emptied once the permissions are known", async () => {
    const index = await start({ isSignedIn: false });
    for (let n = 0; n < 20; n++) {
      await index.add(newPost(`planted-${n}`), {
        marked: false,
        parent: null,
      });
    }
    expect(await waiting(index, "unplaced")).toHaveLength(20);

    index.introduceAll();

    await vi.waitFor(async () =>
      expect(await waiting(index, "unplaced")).toEqual([]),
    );
  });

  it("keeps a row while the permissions aren't known", async () => {
    const index = await start();
    await index.add(newPost("post-1"));

    introduce({ authorization: undefined, permissions: undefined });
    await index.processor.onOperations([index.created("post-1")]);

    expect(await ids(index)).toEqual(["post-1"]);
  });
});

describe("another drive than the noted one", () => {
  async function note(index: Made, driveId: string) {
    await index.permissions.grantPermission(
      driveId,
      "masthead:masthead-system",
      "READ",
      KEY,
    );
  }

  it("lets go of everything once the API is there", async () => {
    const index = await start({ driveId: "copy-drive", isSignedIn: false });
    await note(index, "system-drive");
    index.introduceAll();
    await prepare(index, "post-1");
    const read = vi.spyOn(index.reactor.documents, "getMany");

    await index.processor.onOperations([index.created("post-1")]);
    await sweepAfresh(index);

    expect(read).not.toHaveBeenCalled();
    expect(await ids(index)).toEqual([]);
  });

  /** A host with drives that all look like the API's own. */
  async function host(database: ReturnType<typeof createDatabase>) {
    const { drivePolicy } =
      await import("../../subgraphs/masthead-api/permissions/policy.js");
    const state = {
      global: { name: "masthead-system" },
      auth: { creator: KEY, grants: drivePolicy(KEY).grants },
    };
    const loaded: string[] = [];
    const factory = postIndexFactoryBuilder({
      relationalDb: database,
      host: { key: KEY, address: null },
      client: {},
      getReadModel: () => ({
        getMany: ([id]: string[]) => {
          loaded.push(id);
          return Promise.resolve([{ state }]);
        },
        exists: (ids: string[]) => Promise.resolve(ids.map(() => true)),
        hasRelationship: () => Promise.resolve(false),
      }),
    } as never);
    const drive = (id: string, publicKey: object = publicKeyOf(KEY)) =>
      factory(
        {
          id,
          documentType: "powerhouse/document-drive",
          sig: { publicKey, nonce: "" },
        } as never,
        "switchboard",
      );
    return Object.assign(drive, { loaded });
  }

  const stop = async (records: { processor: unknown }[]) => {
    for (const { processor } of records) {
      await (processor as PostIndex).onDisconnect();
    }
  };

  it("migrates an empty database at once with others", async () => {
    introduce({ authorization: undefined, permissions: undefined });
    for (let run = 0; run < 3; run++) {
      const database = createDatabase();
      const drive = await host(database);

      const records = await Promise.all(
        ["a", "b", "c", "d"].map(async (id) => drive(id)),
      );

      expect(records.flat()).toHaveLength(4);
      await stop(records.flat());
      await database.destroy();
    }
  });

  it("is neither loaded nor given tables if somebody else made it", async () => {
    introduce({ authorization: undefined, permissions: undefined });
    const database = createDatabase();
    const namespaces = vi.spyOn(database, "createNamespace");
    const drive = await host(database);

    // As Connect makes drives, and as anybody else's Switchboard does.
    for (let n = 0; n < 20; n++) {
      expect(await drive(`theirs-${n}`, {})).toEqual([]);
    }

    expect(drive.loaded).toEqual([]);
    expect(namespaces).not.toHaveBeenCalled();
    await database.destroy();
  });

  it("isn't loaded once the API's own is known", async () => {
    const index = await start();
    await note(index, "system-drive");
    const database = createDatabase();
    const drive = await host(database);

    const own = await drive("system-drive");
    expect(await drive("copy-drive")).toEqual([]);

    expect(own).toHaveLength(1);
    expect(drive.loaded).toEqual([]);
    await stop(own);
    await database.destroy();
  });

  it("gets no processor after a restart", async () => {
    const index = await start();
    await note(index, "system-drive");
    const database = createDatabase();
    const first = await (await host(database))("system-drive");
    expect(first).toHaveLength(1);
    await (first[0].processor as PostIndex).sweep();
    await stop(first);

    // A restart: the factory runs before the API has introduced itself.
    introduce({ authorization: undefined, permissions: undefined });
    const drive = await host(database);

    expect(await drive("copy-drive")).toEqual([]);
    const again = await drive("system-drive");
    expect(again).toHaveLength(1);
    await stop(again);
    await database.destroy();
  });
});

describe("how often a sweep comes", () => {
  it("waits longer each time for a document that always fails", async () => {
    const index = await start({ soon: 20 });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await index.add(newPost("post-1"));
    await index.processor.sweep();
    vi.spyOn(index.reactor.relations, "hasRelationship").mockRejectedValue(
      new Error("Broken for good"),
    );
    const sweeps = vi.spyOn(index.permissions, "getUserDocuments");

    await index.processor.sweep();
    await sleep(1_000);

    // Those that made a list: 20, 40, 80, 160, 320 ms apart.
    const lists = sweeps.mock.calls.filter(([address]) => address === KEY);
    expect(lists.length).toBeLessThanOrEqual(7);
  });

  it("comes soon after a delivery that failed during one", async () => {
    const index = await start({ soon: 20 });
    vi.spyOn(console, "error").mockImplementation(() => {});
    // Enough for two portions, between which the delivery has its turn.
    for (let n = 0; n < 60; n++) await index.add(newPost(`early-${n}`));
    await index.processor.sweep();
    const read = index.reactor.documents.getMany;
    index.reactor.documents.getMany = async <T>(wanted: string[]) => {
      await sleep(3);
      return (await read(wanted)) as T[] as never;
    };
    let failures = 4;
    const link = index.reactor.relations.hasRelationship;
    index.reactor.relations.hasRelationship = async (source, target) => {
      if (target === "late" && failures-- > 0) throw new Error("Gone");
      return link(source, target);
    };

    const sweeping = index.processor.sweep();
    await sleep(20);
    await prepare(index, "late");
    await index.processor.onOperations([index.created("late")]);
    await sweeping;

    await vi.waitFor(async () => expect(await ids(index)).toContain("late"), {
      timeout: 2_000,
    });
  });
});

describe("a drive that is gone", () => {
  it("keeps no rows of what was in it", async () => {
    const index = await start();
    await index.add(newPublication("pub-1", "drive-1"));
    await index.add(newPost("post-1"));
    index.gone.add("drive-1");

    await sweepAfresh(index);

    expect(await ids(index)).toEqual([]);
    expect(
      await index.store.selectFrom("publications").select("id").execute(),
    ).toEqual([]);
  });
});

describe("what can't be found for a moment", () => {
  const told = async (index: Made) =>
    (await missingSince(index.store, new Date(Date.now() + 1000))).map(
      ({ id }) => id,
    );
  async function planned() {
    const index = await start({ soon: 20 });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await index.add(newPublication("pub-1", "drive-1"));
    for (const id of ["post-1", "post-2"]) {
      await index.add(newPost(id));
      await index.change(id, scheduled(SLOT));
    }
    return index;
  }

  it("keeps its row, so that a post doesn't go out late", async () => {
    const index = await planned();
    const rows = await index.posts();
    index.hidden.add("post-1");
    await sweepAfresh(index);
    lookAgain("post-1");
    expect(await index.posts()).toEqual(rows);
    // Somebody hears of it if that lasts.
    expect(await told(index)).toEqual(["post-1"]);
    // The list of due posts was checked all the same.
    expect((await lastSweep(index.store))!.getTime()).toBeGreaterThan(
      Date.now() - 1000,
    );
    index.hidden.clear();
    // Without a sweep, and without any operation.
    await vi.waitFor(async () => expect(await told(index)).toEqual([]), {
      timeout: 2000,
    });
    expect(await index.posts()).toEqual(rows);
  });

  it.each(["drive-1", "pub-1"])("takes no other rows along: %s", async (id) => {
    const index = await planned();
    const rows = await index.posts();
    index.hidden.add(id);
    await index.processor.onOperations([index.created(id)]);
    await sweepAfresh(index);
    expect(await index.posts()).toEqual(rows);
    expect(await publicationOfDrive(index.store, "drive-1")).toBe("pub-1");
    expect(await told(index)).toContain("pub-1");
  });

  it("counts for the link to its drive, too", async () => {
    const index = await planned();
    index.links.delete("drive-1>post-1");
    await sweepAfresh(index);
    expect(await ids(index)).toEqual(["post-1", "post-2"]);
    expect(await told(index)).toEqual(["post-1"]);
  });

  it("is erased once it is certainly deleted", async () => {
    const index = await planned();
    index.hidden.add("post-1");
    await sweepAfresh(index);
    index.hidden.clear();
    index.gone.add("post-1");
    await sweepAfresh(index);
    expect(await ids(index)).toEqual(["post-2"]);
    expect(await told(index)).toEqual([]);
  });
});

describe("a query that never returns", () => {
  it("is a failure like any other after a while", async () => {
    const index = await start({ limit: 50 });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(index.reactor.relations, "hasRelationship").mockReturnValueOnce(
      new Promise(() => {}),
    );

    await index.add(newPost("post-1"));

    expect(await ids(index)).toEqual(["post-1"]);
  });
});

describe("lookAgain", () => {
  it("does nothing without a processor", () => {
    expect(() => lookAgain("post-1")).not.toThrow();
  });

  it("updates a row without any operation", async () => {
    const index = await start();
    await index.add(newPost("post-1"));
    // As after the host has given up on the processor: no more deliveries.
    index.documents.set(
      "post-1",
      apply(Post.reducer, index.documents.get("post-1")!, scheduled(SLOT)),
    );

    expect(lookAgain("post-1")).toBeUndefined();

    await vi.waitFor(async () =>
      expect((await index.posts())[0].schedule_at).toBe(SLOT),
    );
  });

  it("never throws", async () => {
    const index = await start();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(index.reactor.documents, "getMany").mockRejectedValue(
      new Error("Gone"),
    );
    await index.close("post-1");

    expect(() => lookAgain("post-1")).not.toThrow();
    expect(() => lookAgain(undefined as never)).not.toThrow();
    await vi.waitFor(async () =>
      expect(await waiting(index, "again")).toHaveLength(1),
    );
  });
});

describe("a look that ran out of time", () => {
  it("is followed by another if it ends after all", async () => {
    const index = await start({ limit: 50 });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await index.add(newPost("post-1"));
    const before = index.documents.get("post-1")!;
    let finish!: (linked: boolean) => void;
    const link = vi.spyOn(index.reactor.relations, "hasRelationship");
    link.mockReturnValueOnce(new Promise((go) => (finish = go)));

    // It has read the post as it is, and stalls; the next try reads anew.
    const delivery = index.processor.onOperations([index.created("post-1")]);
    await vi.waitFor(() => expect(link).toHaveBeenCalled());
    index.documents.set("post-1", apply(Post.reducer, before, scheduled(SLOT)));
    await delivery;
    expect((await index.posts())[0].schedule_at).toBe(SLOT);
    const writes = vi.spyOn(index.store, "insertInto");
    finish(true);
    await vi.waitFor(() => expect(writes).toHaveBeenCalled());

    await vi.waitFor(async () =>
      expect((await index.posts())[0].schedule_at).toBe(SLOT),
    );
    await sleep(100);
    expect((await index.posts())[0].schedule_at).toBe(SLOT);
  });
});

describe("a document that is always too slow", () => {
  it("isn't looked at over and over while nothing changes", async () => {
    const index = await start({ limit: 30, waits: [], soon: 60_000 });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await index.add(newPost("post-1"));
    const { hasRelationship } = index.reactor.relations;
    const link = vi.spyOn(index.reactor.relations, "hasRelationship");
    link.mockImplementation(async (...args) => {
      await sleep(60);
      return hasRelationship(...args);
    });
    index.documents.set(
      "post-1",
      apply(Post.reducer, index.documents.get("post-1")!, scheduled(SLOT)),
    );
    await index.processor.onOperations([index.created("post-1")]);
    // The late one wrote the slot, so there is one more look, and it's the last.
    await sleep(600);
    expect((await index.posts())[0].schedule_at).toBe(SLOT);
    expect(link.mock.calls.length).toBeLessThanOrEqual(2);
  });
});

describe("a sweep asked for while one fails", () => {
  it("comes soon", async () => {
    const index = await start({ soon: 20 });
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (let n = 0; n < 60; n++) await index.add(newPost(`early-${n}`));
    const read = index.reactor.documents.getMany;
    index.reactor.documents.getMany = async <T>(wanted: string[]) => {
      await sleep(3);
      return (await read(wanted)) as T[] as never;
    };
    let failures = 4;
    const link = index.reactor.relations.hasRelationship;
    index.reactor.relations.hasRelationship = async (source, target) => {
      if (target === "early-0") throw new Error("Broken for good");
      if (target === "late" && failures-- > 0) throw new Error("Gone");
      return link(source, target);
    };
    // Long enough that the wait is now far longer than this test.
    for (let n = 0; n < 12; n++) await index.processor.sweep();

    const sweeping = index.processor.sweep();
    await sleep(20);
    await prepare(index, "late");
    await index.processor.onOperations([index.created("late")]);
    await sweeping;

    await vi.waitFor(async () => expect(await ids(index)).toContain("late"), {
      timeout: 3_000,
    });
  });
});

describe("many calls of lookAgain", () => {
  it("count as one while the first still waits", async () => {
    const index = await start();
    await index.add(newPost("post-1"));
    await index.processor.sweep();
    const read = vi.spyOn(index.reactor.documents, "getMany");

    for (let n = 0; n < 100; n++) lookAgain("post-1");
    await sleep(100);

    expect(read).toHaveBeenCalledTimes(1);
  });

  it("aren't taken by a processor that was closed while it opened", async () => {
    const index = await start();
    await index.add(newPost("post-1"));
    await index.processor.onDisconnect();
    await index.processor.initAndUpgrade();
    // Not registered again: nothing would ever take it back.
    expect(index.processor).toHaveProperty("takeBack", undefined);
  });
});
