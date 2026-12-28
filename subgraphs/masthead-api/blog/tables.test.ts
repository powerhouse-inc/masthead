/**
 * The queries on a database of their own: PGlite, or Postgres with
 * `MASTHEAD_TEST_POSTGRES`, which sorts text by its language.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createDatabase } from "../../../processors/post-index/testing-database.js";
import type { Copy } from "../publishing/copies.js";
import { relationalLedger, type Ledger } from "../publishing/ledger.js";
import { noted } from "../publishing/proof.js";
import { publishingTables } from "../publishing/tables.js";
import { createShelf, versionOf, type Shelf } from "./shelf.js";
import { createSites } from "./sites.js";
import { blogTables } from "./tables.js";

let db: IRelationalDb;
let shelf: Shelf;
let ledger: Ledger;

beforeEach(() => {
  db = createDatabase();
  shelf = createShelf(db);
  ledger = relationalLedger(() => publishingTables(db));
});
afterEach(() => db.destroy());

const at = (minute: number) =>
  new Date(Date.UTC(2099, 0, 5, 9, minute)).toISOString();

async function put(
  post_id: string,
  slug: string,
  minute = 0,
  copy_id = "first",
  round = 1,
) {
  const files = [{ name: `${post_id.padEnd(24, "x")}.png` }];
  const copy = {
    ...{ media: files, images: [], tags: ["news", "news", ""] },
    facts: { publication: { name: "The Daily", slug: "the-daily" } },
  } as unknown as Copy;
  await shelf.put({
    ...{ post_id, publication_id: "daily", drive_id: "d", round, copy_id },
    ...{ slug, blog_slug: "the-daily", main_url: null, out_at: at(minute) },
    copy,
  });
}
async function out(post_id: string, slug: string, minute = 0) {
  await ledger.begin([
    {
      ...{ post_id, channel_id: "blog", publication_id: "daily", round: 1 },
      ...{ delivery_id: crypto.randomUUID(), copy_id: "first" },
      ...noted({ kind: "sent" }),
    },
  ]);
  await put(post_id, slug, minute);
}
const takeOff = async (post_id: string) => {
  const [row] = await ledger.rowsOf(post_id);
  await ledger.change(row, { off_at: at(50) });
};

it("gives each article that is out once, page by page", async () => {
  const names = ["a-b", "ab", "a-c", "aa", "a", "b-a", "ba", "b", "a1", "a-1"];
  const all = names.flatMap((name) => [name, `${name}-x`, `${name}x`]);
  for (const [i, slug] of all.entries()) {
    // Many at the same time, so that their names decide.
    await out(`p${i}`, slug, i % 2);
  }
  await takeOff("p3");
  await takeOff("p4");
  for (const first of [1, 4, 28, 50]) {
    const seen: string[] = [];
    let spot: { outAt: string; slug: string } | undefined;
    for (;;) {
      const { items, hasMore } = await shelf.page("daily", { first, spot });
      seen.push(...items.map(({ slug }) => slug));
      const last = items.at(-1);
      if (!hasMore || !last) break;
      expect(items).toHaveLength(first);
      spot = { outAt: last.out_at, slug: last.slug };
    }
    expect(seen).toHaveLength(28);
    expect(new Set(seen).size).toBe(28);
  }
  const { items } = await shelf.page("daily", { first: Infinity });
  expect(items).toHaveLength(28);
  expect((await shelf.page("daily", { first: 5, tag: "news" })).hasMore).toBe(
    true,
  );
  expect(await shelf.page("other", { first: 5 })).toEqual({
    ...{ items: [], hasMore: false },
  });
}, 60_000);

it("finds what is out among many that were taken down", async () => {
  for (let i = 0; i < 230; i++) {
    await out(`p${i}`, `a${i}`, i % 60);
    if (i % 50 !== 0) await takeOff(`p${i}`);
  }
  const { items, hasMore } = await shelf.page("daily", { first: 4 });
  expect(items).toHaveLength(4);
  expect(hasMore).toBe(true);
  const rest = await shelf.page("daily", { first: 5 });
  expect([rest.items.length, rest.hasMore]).toEqual([5, false]);
}, 60_000);

it("notes everything as told, in the words of a single call", async () => {
  await out("p1", "one", 1);
  await out("p2", "two", 2);
  await takeOff("p1");
  await shelf.allTold("daily");
  const two = (await shelf.ofPost("p2"))!;
  expect(two.told).toBe(versionOf(two));
  expect((await shelf.ofPost("p1"))?.told).toBe("off");
});

it("keeps a later round when an old hand-over comes through late", async () => {
  await put("p1", "one", 5, "second", 2);
  await put("p1", "one", 0, "first", 1);
  expect(await shelf.ofPost("p1")).toMatchObject({
    ...{ round: 2, copy_id: "second" },
  });
  // Also if the later one arrives while the old one is being written.
  await Promise.all([
    put("p2", "two", 5, "second", 2),
    put("p2", "two", 0, "first", 1),
  ]);
  expect(await shelf.ofPost("p2")).toMatchObject({ round: 2 });
});

it("keeps the names of files, the tags and a site as they were", async () => {
  await out("p1", "one");
  await put("p1", "one", 5, "second");
  expect(await shelf.ofPost("p1")).toMatchObject({
    ...{
      copy_id: "second",
      out_at: at(0),
      changed_at: at(5),
      tags: '["news"]',
    },
  });
  const tables = await blogTables(db);
  const files = await tables.selectFrom("files").selectAll().execute();
  expect(files).toHaveLength(1);
  const sites = createSites(db);
  const refreshUrl = "https://a.example/x";
  const { secret } = await sites.save("daily", { address: null, refreshUrl });
  expect(secret).toHaveLength(43);
  expect(await sites.called()).toEqual(["daily"]);
  await sites.save("daily", { address: null, refreshUrl: null });
  expect(await sites.of("daily")).toBeUndefined();
});
