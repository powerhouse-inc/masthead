/** One publication for each address, whatever happens in between. */
import type { PHDocument } from "document-model";
import type { MockInstance } from "vitest";
import { ownTables } from "./accepted.js";
import {
  giveUpAll,
  moveTo,
  publicationAt,
  settleAddress,
} from "./addresses.js";
import { findPublication, type DriveId } from "./permissions/find.js";
import { switchboard } from "./permissions/switchboard.js";
import { start } from "./start.js";
import {
  createTestApi,
  databaseOf,
  PEOPLE,
  refusal,
  type Created,
  type TestApi,
} from "./testing.js";

const { admin, editor, stranger } = PEOPLE;

let api: TestApi;
let log: MockInstance<typeof console.error>;
beforeEach(() => {
  api = createTestApi();
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const logged = () =>
  log.mock.calls
    .map(([line]) => String(line))
    .filter((line) => line.includes("[masthead]"));
const slugOf = ({ driveId }: Created) => api.publication(driveId).slug;
const holderOf = ({ driveId, publicationId }: Created) => ({
  driveId,
  publicationId,
});
const at = (slug: string) =>
  publicationAt({ relationalDb: databaseOf(api.permissions) }, slug);
const change = (one: Created, args: object, person = admin) =>
  api.run("mastheadUpdateSettings", { driveId: one.driveId, ...args }, person);
const publicationIn = async ({ driveId }: Created) =>
  (await findPublication(driveId as DriveId))!;
const slugs = async () => {
  const db = await ownTables();
  const rows = await db.selectFrom("addresses").select("slug").execute();
  return rows.map(({ slug }) => slug).toSorted();
};
/** As before there was a table. */
const forgetAll = async () =>
  (await ownTables()).deleteFrom("addresses").execute();

/** The reactor can't find this document until it is told to stop. */
function hide(id: string): () => void {
  const { client, view } = switchboard();
  const getMany = client.read.getMany.bind(client.read);
  const get = view.get.bind(view);
  const spies = [
    vi.spyOn(client.read, "getMany").mockImplementation((ids, ...rest) =>
      getMany(
        ids.filter((one) => one !== id),
        ...rest,
      ),
    ),
    vi
      .spyOn(view, "get")
      .mockImplementation((one, ...rest) =>
        one === id ? Promise.reject(new Error("not found")) : get(one, ...rest),
      ),
  ];
  return () => {
    for (const spy of spies) spy.mockRestore();
  };
}

describe("an address", () => {
  it("leads to its publication, from its first day to its last", async () => {
    const one = await api.create(admin);
    await expect(at("the-daily")).resolves.toEqual({
      ...holderOf(one),
      ...{ isFormer: false, before: null },
    });
    await expect(at("nobodys")).resolves.toBeUndefined();
    await change(one, { slug: "news" });
    await expect(at("news")).resolves.toMatchObject(holderOf(one));
    await expect(at("the-daily")).resolves.toBeUndefined();
    await (
      await switchboard().client.write.deleteDocument(one.driveId)
    ).readable;
    await start();
    await expect(slugs()).resolves.toEqual([]);
  });

  it.each(["publicationId", "driveId"] as const)(
    "stays taken while the document in %s can't be found, and nobody else waits",
    async (part) => {
      const one = await api.create(admin);
      const other = await api.create(stranger, { name: "Other" });
      const show = hide(one[part]);
      const next = await api.create(editor);
      expect(slugOf(next)).toBe("the-daily-2");
      await expect(
        change(other, { slug: "the-daily" }, stranger),
      ).rejects.toMatchObject(refusal("SLUG_TAKEN", /taken.*another/));
      await expect(change(other, { slug: "news" }, stranger)).resolves.toBe(
        true,
      );
      await start();
      show();
      await start();
      await expect(at("the-daily")).resolves.toMatchObject(holderOf(one));
      expect(slugOf(one)).toBe("the-daily");
    },
  );

  it("is free at once when the drive or the publication was deleted", async () => {
    for (const part of ["driveId", "publicationId"] as const) {
      const one = await api.create(admin, { name: part });
      const slug = slugOf(one) ?? "";
      await (
        await switchboard().client.write.deleteDocument(one[part])
      ).readable;
      const next = await api.create(stranger, { name: part });
      expect(slugOf(next)).toBe(slug);
      await start();
      await expect(at(slug)).resolves.toMatchObject(holderOf(next));
    }
  });

  it("isn't lost to somebody else with a new key of the Switchboard", async () => {
    const one = await api.create(admin);
    const { host } = switchboard();
    const { key } = host;
    host.key = "did:key:another";
    const other = { driveId: "other", publicationId: "other" };
    const { firstFree } = await import("./addresses.js");
    await expect(firstFree(other, ["the-daily", "free"])).resolves.toBe("free");
    host.key = key;
    await expect(at("the-daily")).resolves.toMatchObject(holderOf(one));
  });

  it("isn't entered if the publication would refuse it", async () => {
    const one = await api.create(admin);
    for (const slug of ["Not one!", "x".repeat(300)]) {
      await expect(change(one, { slug })).rejects.toMatchObject(
        refusal("INVALID_SLUG", /lowercase/),
      );
    }
    await expect(change(one, { slug: "a\0b" })).rejects.toThrow();
    await expect(slugs()).resolves.toEqual(["the-daily"]);
  });
});

describe("a change of address that breaks off", () => {
  it.each([false, true])(
    "leaves one too many at most, and the start tidies up (written: %s)",
    async (isWritten) => {
      const one = await api.create(admin);
      const publication = await publicationIn(one);
      const lost = new Error("the process is gone");
      // Before the publication has it, or before the table hears of that.
      const broken = moveTo(publication, "news", async () => {
        if (isWritten) {
          const { Publication } =
            await import("../../document-models/publication/index.js");
          await api.write(
            one.publicationId,
            Publication.actions.updateSettings({ slug: "news" }),
          );
        }
        throw lost;
      });
      await expect(broken).rejects.toBe(lost);
      // Both are kept until it is certain which one it is.
      await expect(slugs()).resolves.toEqual(["news", "the-daily"]);
      const other = await api.create(stranger);
      expect(slugOf(other)).toBe("the-daily-2");
      await start();
      await expect(slugs()).resolves.toEqual([
        ...(isWritten ? ["news"] : []),
        ...(isWritten ? [] : ["the-daily"]),
        "the-daily-2",
      ]);
      await expect(at(slugOf(one) ?? "")).resolves.toMatchObject(holderOf(one));
    },
  );

  it("gives the new one back at once if it was refused", async () => {
    const one = await api.create(admin);
    const publication = await publicationIn(one);
    const no = refusal("CONFLICT", /./);
    await expect(
      moveTo(publication, "news", () =>
        Promise.reject(
          Object.assign(new Error("no"), {
            name: "GraphQLError",
            extensions: { code: "CONFLICT" },
          }),
        ),
      ),
    ).rejects.toMatchObject({ extensions: no.extensions });
    await expect(slugs()).resolves.toEqual(["the-daily"]);
  });

  it("isn't tidied up by an earlier state of the publication", async () => {
    const one = await api.create(admin);
    const old = await publicationIn(one);
    await change(one, { slug: "news" });
    await expect(settleAddress(old)).rejects.toThrow(/Try again/);
    await expect(slugs()).resolves.toEqual(["news"]);
    await expect(at("news")).resolves.toMatchObject(holderOf(one));
  });
});

it("is another one if somebody got it just before the publication was finished", async () => {
  const other = await api.create(stranger, { name: "Other" });
  const { permissions } = api;
  const grant = permissions.grantPermission.bind(permissions);
  let isTaken = false;
  vi.spyOn(permissions, "grantPermission").mockImplementation(
    async (id, address, ...rest) => {
      if (address === "masthead:all-publications" && !isTaken) {
        isTaken = true;
        await change(other, { slug: "the-daily" }, stranger);
      }
      return grant(id, address, ...rest);
    },
  );
  const one = await api.create(admin);
  expect(isTaken).toBe(true);
  expect([slugOf(other), slugOf(one)]).toEqual(["the-daily", "the-daily-2"]);
  await expect(at("the-daily-2")).resolves.toMatchObject(holderOf(one));
});

it("stays with a publication that is finished while somebody else asks for it", async () => {
  const other = await api.create(stranger, { name: "Other" });
  const { permissions } = api;
  const grant = permissions.grantPermission.bind(permissions);
  const users = permissions.getUserDocuments.bind(permissions);
  const isOver = Promise.withResolvers<void>();
  let asking: Promise<unknown> | undefined;
  vi.spyOn(permissions, "grantPermission").mockImplementation(
    async (id, address, ...rest) => {
      if (address === "masthead:all-publications" && !asking) {
        const isHeld = Promise.withResolvers<void>();
        // Whoever asks has heard that it isn't finished, and goes on too late.
        const second = vi.spyOn(permissions, "getUserDocuments");
        let count = 0;
        second.mockImplementation(async (...args) => {
          const answer = await users(...args);
          const isTheirs = args[0].endsWith("publications") && ++count === 2;
          if (isTheirs) {
            isHeld.resolve();
            await isOver.promise;
          }
          return answer;
        });
        asking = change(other, { slug: "the-daily" }, stranger).catch(
          (error: unknown) => error,
        );
        await isHeld.promise;
        second.mockRestore();
      }
      return grant(id, address, ...rest);
    },
  );
  const one = await api.create(admin);
  isOver.resolve();
  await expect(asking).resolves.toMatchObject(refusal("SLUG_TAKEN", /./));
  expect([slugOf(one), slugOf(other)]).toEqual(["the-daily", "other"]);
  await expect(at("the-daily")).resolves.toMatchObject(holderOf(one));
});

describe("publications from before the table", () => {
  it("don't keep an address that they leave while they are entered", async () => {
    const one = await api.create(admin);
    const other = await api.create(stranger, { name: "Other" });
    await giveUpAll(one.publicationId);
    let isMoved = false;
    // It moves right after somebody else's call has read it.
    const { read } = switchboard().client;
    const log = read.getOperations.bind(read);
    vi.spyOn(read, "getOperations").mockImplementation(async (id, ...rest) => {
      const answer = await log(id, ...rest);
      if (id === one.publicationId && !isMoved) {
        isMoved = true;
        await change(one, { slug: "news" });
      }
      return answer;
    });
    await change(other, { slug: "elsewhere" }, stranger);
    expect(isMoved).toBe(true);
    await expect(slugs()).resolves.toEqual(["elsewhere", "news"]);
  });

  it("are entered before anybody else gets an address, the oldest first", async () => {
    const one = await api.create(admin);
    await forgetAll();
    const next = await api.create(stranger);
    expect(slugOf(next)).toBe("the-daily-2");
    await forgetAll();
    await start();
    await expect(slugs()).resolves.toEqual(["the-daily", "the-daily-2"]);
    await expect(at("the-daily")).resolves.toMatchObject(holderOf(one));
  });

  it("of which two share one: the older keeps it, and all who can help hear of it", async () => {
    const one = await api.create(admin);
    await giveUpAll(one.publicationId);
    // As it could happen before the table: the first can't be found.
    const show = hide(one.publicationId);
    await new Promise((go) => setTimeout(go, 5));
    const two = await api.create(stranger);
    show();
    expect(slugOf(two)).toBe("the-daily");
    await forgetAll();
    log.mockClear();
    await start();
    await expect(at("the-daily")).resolves.toMatchObject(holderOf(one));
    expect(logged()).toEqual([
      expect.stringMatching(
        new RegExp(`${two.publicationId}.*${one.publicationId}.*"the-daily"`),
      ),
    ]);
    const warning = async ({ driveId }: Created, person: string) =>
      (
        await api.run<{ warning: string | null }>(
          "mastheadMe",
          { driveId },
          person,
        )
      ).warning;
    await expect(warning(two, stranger)).resolves.toMatch(
      /has the address "the-daily", too.*Choose another/,
    );
    await expect(warning(one, admin)).resolves.toBeNull();
    // With another address, all is well.
    await change(two, { slug: "news" }, stranger);
    await expect(warning(two, stranger)).resolves.toBeNull();
    await expect(slugs()).resolves.toEqual(["news", "the-daily"]);
  });
});

describe("an address that somebody had before", () => {
  /** The first has moved to "news", and its readers have links. */
  async function moved() {
    const one = await api.create(admin);
    const publication = await publicationIn(one);
    await moveTo(publication, "news", () => writeSlug(one, "news"), {
      hadReaders: true,
    });
    return one;
  }
  async function writeSlug({ publicationId }: Created, slug: string) {
    const { Publication } =
      await import("../../document-models/publication/index.js");
    const update = Publication.actions.updateSettings({ slug });
    await api.write(publicationId, update);
  }

  it("still leads there, and nobody gets it by accident", async () => {
    const one = await moved();
    await expect(at("the-daily")).resolves.toEqual({
      ...holderOf(one),
      ...{ isFormer: true, before: null },
    });
    const two = await api.create(stranger);
    expect(slugOf(two)).toBe("the-daily-2");
    await expect(
      change(two, { slug: "the-daily" }, stranger),
    ).rejects.toMatchObject(refusal("SLUG_USED_BEFORE", /old links/));
    await start();
    await expect(at("the-daily")).resolves.toMatchObject({ isFormer: true });
    // Its own it can always have back.
    await change(one, { slug: "the-daily" });
    await expect(at("the-daily")).resolves.toMatchObject({ isFormer: false });
  });

  it("can be taken over on purpose, and goes back if that is refused", async () => {
    const one = await moved();
    const two = await api.create(stranger);
    const publication = await publicationIn(two);
    const no = Object.assign(new Error("no"), { name: "GraphQLError" });
    const takeOver = { takeOver: true };
    await expect(
      moveTo(publication, "the-daily", () => Promise.reject(no), takeOver),
    ).rejects.toBe(no);
    await expect(at("the-daily")).resolves.toEqual({
      ...holderOf(one),
      ...{ isFormer: true, before: null },
    });
    const write = () => writeSlug(two, "the-daily");
    await moveTo(publication, "the-daily", write, takeOver);
    await expect(at("the-daily")).resolves.toEqual({
      ...holderOf(two),
      ...{ isFormer: false, before: holderOf(one) },
    });
  });

  it("goes back to whoever had it if the new one leaves, and nothing was ever out there", async () => {
    const one = await moved();
    const two = await api.create(stranger);
    await change(two, { slug: "the-daily", takeOver: true }, stranger);
    await change(two, { slug: "elsewhere" }, stranger);
    await expect(at("the-daily")).resolves.toEqual({
      ...holderOf(one),
      ...{ isFormer: true, before: null },
    });
  });

  it("goes back to whoever had it if a takeover breaks off", async () => {
    const one = await moved();
    const two = await api.create(stranger);
    const lost = new Error("the process is gone");
    await expect(
      moveTo(
        ...([await publicationIn(two), "the-daily"] as const),
        () => Promise.reject(lost),
        { takeOver: true },
      ),
    ).rejects.toBe(lost);
    await settleAddress(await publicationIn(two), true);
    await expect(at("the-daily")).resolves.toEqual({
      ...holderOf(one),
      ...{ isFormer: true, before: null },
    });
  });

  it("is never one that the publication never had", async () => {
    const one = await api.create(admin);
    const lost = new Error("the process is gone");
    const publication = await publicationIn(one);
    await expect(
      moveTo(publication, "never-had", () => Promise.reject(lost), {
        hadReaders: true,
      }),
    ).rejects.toBe(lost);
    await settleAddress(publication, true);
    await expect(slugs()).resolves.toEqual(["the-daily"]);
    // The same without a restart, by the next change.
    await expect(
      moveTo(publication, "never-had", () => Promise.reject(lost)),
    ).rejects.toBe(lost);
    await moveTo(publication, "news", () => writeSlug(one, "news"), {
      hadReaders: true,
    });
    await expect(slugs()).resolves.toEqual(["news", "the-daily"]);
  });
});

it("changes while another publication's drive can't be renamed for a long time", async () => {
  const one = await api.create(admin);
  const two = await api.create(stranger, { name: "Other" });
  const { write } = switchboard().client;
  const execute = write.execute.bind(write);
  let go = () => {};
  const held = new Promise<void>((resolve) => {
    go = resolve;
  });
  let isHeld = false;
  vi.spyOn(write, "execute").mockImplementation(async (id, ...rest) => {
    if (id === one.driveId) {
      isHeld = true;
      await held;
    }
    return execute(id, ...rest);
  });
  const slow = change(one, { slug: "slow", name: "Slow" });
  await vi.waitFor(() => expect(isHeld).toBe(true));
  await expect(change(two, { slug: "quick" }, stranger)).resolves.toBe(true);
  const three = await api.create(editor);
  expect(slugOf(three)).toBe("the-daily");
  go();
  await expect(slow).resolves.toBe(true);
});

it("goes to one of two who want the same at once", async () => {
  const all = await Promise.all(
    Array.from({ length: 6 }, (_, n) => api.create(admin, { name: `No ${n}` })),
  );
  const outcomes = await Promise.allSettled(
    all.map((one) => change(one, { slug: "same" })),
  );
  const won = outcomes.flatMap(({ status }, n) =>
    status === "fulfilled" ? [all[n]] : [],
  );
  expect(won).toHaveLength(1);
  await expect(at("same")).resolves.toMatchObject(holderOf(won[0]));
  const used = api
    .documents("masthead/publication")
    .map(({ state }: PHDocument) => (state as never)["global"]["slug"]);
  expect(new Set(used).size).toBe(6);
});
