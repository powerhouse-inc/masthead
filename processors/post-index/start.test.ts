/** The start of the index, when queries fail, hang or come late. */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import type { KyselyPlugin } from "kysely";
import { afterEach, describe, expect, it, vi } from "vitest";
import { drivePolicy } from "../../subgraphs/masthead-api/permissions/policy.js";
import {
  introduce,
  publicKeyOf,
} from "../../subgraphs/masthead-api/permissions/switchboard.js";
import { Permissions } from "../../subgraphs/masthead-api/testing-permissions.js";
import { postIndexFactoryBuilder, stopHealing } from "./factory.js";
import type { PostIndex } from "./processor.js";
import { lastSweep, lookAgain } from "./queries.js";
import type { DB } from "./schema.js";
import { createDatabase } from "./testing-database.js";
import { KEY } from "./testing.js";

const OTHER_KEY = "did:key:zDnaeeWSdiAfgRUU1wNMqHzdkBhoRVEtXNbS4rQ13VtDmw6Qx";
const NOTE = "masthead:masthead-system";
const PATIENCE = {
  hostWait: 30_000,
  first: 5,
  longest: 40,
  limit: 10_000,
  tellAfter: 100,
  healAfter: 100,
};

const databases: IRelationalDb[] = [];
const running: PostIndex[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await stopHealing();
  for (const processor of running.splice(0)) await processor.onDisconnect();
  for (const database of databases.splice(0)) await database.destroy();
});

const sleep = (ms: number) => new Promise((go) => setTimeout(go, ms));

/** Makes chosen queries fail or wait, counted over all that the start asks. */
function faults() {
  const state = { n: 0, fail: (_n: number) => false, late: 0 };
  const step = () => {
    state.n += 1;
    if (state.fail(state.n)) throw new Error("Connection terminated");
  };
  const plugin: KyselyPlugin = {
    transformQuery: ({ node }) => (step(), node),
    transformResult: async ({ result }) => {
      if (state.late > 0) await sleep(state.late);
      return result;
    },
  };
  /** The same database, with every way to it going through `step`. */
  const wrap = (database: IRelationalDb): IRelationalDb =>
    ({
      createNamespace: async (namespace: string) => {
        step();
        const store = await database.createNamespace<DB>(namespace);
        return store.withPlugin(plugin);
      },
      queryNamespace: (namespace: string) => {
        const query = database.queryNamespace<DB>(namespace);
        return {
          selectFrom: (table: "notes") => (step(), query.selectFrom(table)),
        };
      },
    }) as never;
  return { state, step, wrap };
}

/** A Switchboard's database, permission tables and drives. */
function switchboardOf({ database = createDatabase(), key = KEY } = {}) {
  if (!databases.includes(database)) databases.push(database);
  const permissions = new Permissions();
  const fault = faults();
  const introduceAll = () =>
    introduce({
      host: { key, address: null },
      client: {} as never,
      authorization: {} as never,
      permissions,
    });
  const forgetApi = () =>
    introduce({ authorization: undefined, permissions: undefined });
  const state = {
    global: { name: "masthead-system" },
    auth: { creator: key, grants: drivePolicy(key).grants },
  };
  const loads = { now: 0, most: 0, ids: [] as string[] };
  /** Drives that are deleted. */
  const gone = new Set<string>();
  const view = {
    getMany: async ([id]: string[]) => {
      fault.step();
      loads.ids.push(id);
      loads.most = Math.max(loads.most, ++loads.now);
      await sleep(5);
      loads.now -= 1;
      return [{ state, header: { id, documentType: "other" } }];
    },
    exists: (ids: string[]) => Promise.resolve(ids.map((id) => !gone.has(id))),
    hasRelationship: () => Promise.resolve(false),
  };
  const list = permissions.getUserDocuments.bind(permissions);
  permissions.getUserDocuments = async (address: string) => {
    fault.step();
    return await list(address);
  };
  const factory = (patience: object = PATIENCE) => {
    const make = postIndexFactoryBuilder(
      {
        relationalDb: fault.wrap(database),
        host: { key, address: null },
        client: {},
        getReadModel: () => view,
      } as never,
      patience,
    );
    return async (id: string, publicKey: object = publicKeyOf(key)) => {
      const records = await make(
        {
          id,
          documentType: "powerhouse/document-drive",
          sig: { publicKey, nonce: "" },
        } as never,
        "switchboard",
      );
      const processors = records.map((r) => r.processor as PostIndex);
      running.push(...processors);
      return processors;
    };
  };
  const note = async (driveId: string, by = key) => {
    await permissions.grantPermission(driveId, NOTE, "READ", by);
  };
  const store = () => database.queryNamespace<DB>("masthead_post_index");
  const isUp = async () =>
    vi.waitFor(async () => expect(await lastSweep(store())).toBeDefined(), {
      timeout: 10_000,
    });
  return {
    gone,
    database,
    permissions,
    fault,
    loads,
    introduceAll,
    forgetApi,
    factory,
    note,
    store,
    isUp,
  };
}

const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});

describe("a failing query at the start", () => {
  it("is tried again, whichever it is", { timeout: 120_000 }, async () => {
    quiet();
    const count = async (failAt: number) => {
      const api = switchboardOf();
      api.introduceAll();
      await api.note("system");
      api.fault.state.fail = (n) => n === failAt;
      const [processor] = await api.factory()("system");
      expect(processor, `query ${failAt}`).toBeDefined();
      await api.isUp();
      return api.fault.state.n;
    };
    const queries = await count(0);

    // The tables' queries are alike after the first twenty.
    for (let n = 1; n <= queries; n += n < 20 ? 1 : 3) await count(n);
  });

  it("is tried again after a while of them", async () => {
    const log = quiet();
    const api = switchboardOf();
    api.introduceAll();
    await api.note("system");
    api.fault.state.fail = () => true;

    // The host isn't kept waiting for long.
    const [processor] = await api.factory({ ...PATIENCE, hostWait: 20 })(
      "system",
    );
    expect(processor).toBeDefined();
    await sleep(300);
    expect(await lastSweep(api.store())).toBeUndefined();
    expect(log.mock.calls.map(String).join()).toContain("hasn't started");

    api.fault.state.fail = () => false;
    await api.isUp();
  });

  it("is given up with the processor", async () => {
    quiet();
    const api = switchboardOf();
    // Without the API, so that nothing else asks for anything.
    api.forgetApi();
    api.fault.state.fail = () => true;
    const [processor] = await api.factory({ ...PATIENCE, hostWait: 20 })(
      "system",
    );

    await processor.onDisconnect();
    const asked = api.fault.state.n;
    await sleep(100);

    expect(api.fault.state.n).toBe(asked);
  });
});

describe("a drive's header without a key", () => {
  it("gets the index if the drive is the noted one", async () => {
    const api = switchboardOf();
    api.introduceAll();
    await api.note("system");
    await api.factory()("system");
    await api.isUp();
    api.forgetApi();
    const drive = api.factory();

    expect(await drive("system", {})).toHaveLength(1);
    expect(await drive("theirs", {})).toEqual([]);
  });

  it("gets none, at once, where there are no tables yet", async () => {
    const api = switchboardOf();
    const make = vi.spyOn(api.database, "createNamespace");
    const from = Date.now();

    expect(await api.factory()("theirs", {})).toEqual([]);

    expect(Date.now() - from).toBeLessThan(10_000);
    expect(make).not.toHaveBeenCalled();
    expect(api.loads.ids).toEqual([]);
  });
});

describe("an outdated note", () => {
  async function ran(api: ReturnType<typeof switchboardOf>, id: string) {
    api.introduceAll();
    await api.note(id);
    await api.factory()(id);
    await api.isUp();
  }

  it("of another key doesn't refuse the new drive", async () => {
    const before = switchboardOf();
    await ran(before, "old-system");
    const now = switchboardOf({ database: before.database, key: OTHER_KEY });
    now.introduceAll();
    now.fault.state.late = 5;

    // The API has made the drive, and not noted it yet.
    expect(await now.factory()("new-system")).toHaveLength(1);
  });

  it("counts as none before the API is there", async () => {
    const before = switchboardOf();
    await ran(before, "old-system");
    const now = switchboardOf({ database: before.database, key: OTHER_KEY });
    now.forgetApi();

    expect(await now.factory()("new-system")).toHaveLength(1);
  });

  it("of a drive that is made again doesn't refuse it", async () => {
    const before = switchboardOf();
    await ran(before, "old-system");
    // The permission tables no longer note any drive.
    const now = switchboardOf({ database: before.database });
    now.introduceAll();
    now.fault.state.late = 5;

    expect(await now.factory()("new-system")).toHaveLength(1);
  });
});

describe("drives that look like the API's before any note", () => {
  it("are loaded one at a time", async () => {
    const api = switchboardOf();
    api.forgetApi();
    const drive = api.factory();

    await Promise.all(["a", "b", "c", "d", "e"].map((id) => drive(id)));

    expect(api.loads.ids).toHaveLength(5);
    expect(api.loads.most).toBe(1);
  });
});

/** A start before the API, with the note of an earlier one. */
async function restart(noted: string) {
  const before = switchboardOf();
  before.introduceAll();
  await before.note(noted);
  await before.factory()(noted);
  await before.isUp();
  for (const processor of running.splice(0)) await processor.onDisconnect();
  const store = await before.database.createNamespace<DB>(
    "masthead_post_index",
  );
  await store.deleteFrom("notes").where("name", "=", "last-sweep").execute();
  const now = switchboardOf({ database: before.database });
  now.forgetApi();
  return now;
}

describe("a note of a drive that is gone", () => {
  it("doesn't refuse the API's drive", async () => {
    const api = await restart("lost");
    api.gone.add("lost");

    expect(await api.factory()("system")).toHaveLength(1);
  });

  it("still refuses others while that drive exists", async () => {
    const api = await restart("system");

    expect(await api.factory()("copy")).toEqual([]);
  });
});

describe("the API's drive without a processor", () => {
  const healed = async (api: ReturnType<typeof switchboardOf>) => {
    const log = quiet();
    api.introduceAll();
    await api.note("system");
    await api.isUp();
    expect(log.mock.calls.map(String).join()).toContain("Restart");
    // It takes what the API writes, too.
    expect(() => lookAgain("post-1")).not.toThrow();
  };

  it("is looked after once the API is there: an unreadable header", async () => {
    const api = switchboardOf();
    api.forgetApi();
    // No note yet, and the host couldn't read the header.
    expect(await api.factory()("system", {})).toEqual([]);
    expect(await lastSweep(api.store())).toBeUndefined();

    await healed(api);
  });

  it("is looked after once the API is there: a note of another", async () => {
    const api = await restart("other");

    expect(await api.factory()("system")).toEqual([]);
    expect(await lastSweep(api.store())).toBeUndefined();

    await healed(api);
  });

  it("isn't looked after any more once the host brings its own", async () => {
    const api = switchboardOf();
    api.forgetApi();
    const factory = api.factory();
    // The host couldn't read the header the first time.
    expect(await factory("system", {})).toEqual([]);
    await healed(api);
    const kept = globalThis as unknown as Record<symbol, Set<unknown>>;
    const lookers = kept[Symbol.for("masthead.post-index.look-again")];
    expect(lookers.size).toBe(1);
    const [own] = lookers;

    expect(await factory("system")).toHaveLength(1);
    await vi.waitFor(() => expect(lookers.has(own)).toBe(false));
    expect(lookers.size).toBe(1);
  });

  it("is left alone while it has one", async () => {
    const log = quiet();
    const api = switchboardOf();
    api.introduceAll();
    await api.note("system");
    await api.factory()("system");
    await api.isUp();
    await sleep(200);

    expect(log).not.toHaveBeenCalled();
  });
});

describe("many publication drives at a restart", () => {
  it("leave no processor behind, also with a slow database", async () => {
    const api = await restart("system");
    api.fault.state.late = 20;
    const drive = api.factory({ ...PATIENCE, hostWait: 1_000 });

    const made = await Promise.all(
      Array.from({ length: 100 }, (_, n) => drive(`publication-${n}`)),
    );

    expect(made.flat()).toEqual([]);
  });
});
