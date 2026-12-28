import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PageCopy } from "../../../../lib/page-copy.js";
import { createKeeping, tidyCopies, type Kept, FORMAT } from "./kept-copy.js";
import { memoryShelf, type Shelf } from "./shelf.js";

const NOW = Date.parse("2027-01-12T09:00:00Z");
const DAY = 86_400_000;
beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

const copyOf = (address = "0xada", posts = ["one"]) =>
  ({
    ...{
      mark: "a.1",
      from: null,
      me: { id: address, name: "", role: "ADMIN" },
    },
    ...{ publication: { id: "p" }, around: {}, here: [{ postId: "one" }] },
    posts: new Map(posts.map((id) => [id, { id }])),
  }) as unknown as PageCopy;
const keptOf = (copy = copyOf()): Kept => ({ copy, time: NOW, offset: 250 });
const at = (shelf: Shelf, address = "0xada", driveId = "drive") =>
  createKeeping({ shelf, address, driveId, base: "https://s.example" });

it("gives back what the server said, but not who was there", async () => {
  const shelf = memoryShelf();
  at(shelf).save(keptOf());
  await wait(1000);
  expect(await at(shelf).load()).toEqual({
    ...keptOf(),
    copy: { ...copyOf(), here: [] },
  });
  // Another person, another publication, another Switchboard.
  expect(await at(shelf, "0xbo").load()).toBeNull();
  expect(await at(shelf, "0xada", "other").load()).toBeNull();
});

it("writes at most every few seconds, and the last one in the end", async () => {
  const shelf = memoryShelf();
  const set = vi.spyOn(shelf, "set");
  const keeping = at(shelf);
  for (let count = 0; count < 60; count++) {
    keeping.save(keptOf(copyOf("0xada", [`post ${count}`])));
    await wait(500);
  }
  expect(set.mock.calls.length).toBeLessThan(8);
  expect(set.mock.calls.length).toBeGreaterThan(4);
  await wait(6000);
  const kept = await at(shelf).load();
  expect([...(kept?.copy.posts.keys() ?? [])]).toEqual(["post 59"]);
});

it("notes only the time if nothing has changed", async () => {
  const shelf = memoryShelf();
  const keeping = at(shelf);
  const copy = copyOf();
  keeping.save(keptOf(copy));
  await wait(1000);
  const set = vi.spyOn(shelf, "set");
  for (let count = 1; count <= 40; count++) {
    const mark = `a.${count}`;
    keeping.save({ ...keptOf({ ...copy, mark }), time: NOW + count });
    await wait(3000);
  }
  expect(set.mock.calls.length).toBeLessThan(6);
  for (const [entries] of set.mock.calls) {
    expect(Object.keys(entries)).toEqual([expect.stringMatching(/^about /)]);
  }
  expect((await at(shelf).load())?.time).toBeGreaterThan(NOW);
});

it("throws away a format that it doesn't know, and what is a month old", async () => {
  const shelf = memoryShelf();
  at(shelf).save(keptOf());
  await wait(1000);
  await wait(31 * DAY);
  expect(await at(shelf).load()).toBeNull();
  expect(shelf.entries.size).toBe(0);

  at(shelf).save(keptOf());
  await wait(1000);
  const [key] = [...shelf.entries.keys()].filter((one) => /^about/.test(one));
  shelf.entries.set(key, { ...(shelf.entries.get(key) as object), format: 1 });
  expect(await at(shelf).load()).toBeNull();
  expect(shelf.entries.size).toBe(0);
});

it("does without where nothing is kept, and gives the room back if it is full", async () => {
  const no = () => Promise.reject(new Error("QuotaExceededError"));
  const none = { get: no, set: no, delete: no, keys: no };
  const keeping = at(none);
  expect(await keeping.load()).toBeNull();
  keeping.save(keptOf());
  await wait(60_000);
  await keeping.forget();
  await tidyCopies(none, null, NOW);

  const shelf = memoryShelf();
  at(shelf).save(keptOf());
  await wait(1000);
  const full = vi.fn(no);
  const later = at({ ...shelf, set: full });
  later.save(keptOf());
  await wait(1000);
  expect(shelf.entries.size).toBe(0);
  later.save(keptOf());
  await wait(60_000);
  expect(full).toHaveBeenCalledTimes(1);
});

it("is gone for good once it is forgotten, also if a write was planned", async () => {
  const shelf = memoryShelf();
  const keeping = at(shelf);
  keeping.save(keptOf());
  await keeping.forget();
  keeping.save(keptOf());
  await wait(60_000);
  expect(shelf.entries.size).toBe(0);
});

it("stays for the person who is signed in, and for nobody else", async () => {
  const shelf = memoryShelf();
  for (const address of ["0xada", "0xbo"]) {
    at(shelf, address).save(keptOf(copyOf(address)));
  }
  await wait(1000);
  await tidyCopies(shelf, "0xbo", NOW + DAY);
  expect(await at(shelf, "0xada").load()).toBeNull();
  expect(await at(shelf, "0xbo").load()).not.toBeNull();
  await tidyCopies(shelf, "0xbo", NOW + 31 * DAY);
  expect(shelf.entries.size).toBe(0);
  at(shelf).save(keptOf());
  await wait(1000);
  await tidyCopies(shelf, null, NOW);
  expect(shelf.entries.size).toBe(0);
});

/** What the copy is made of, by the format that has it. */
const FORMATS: Record<number, string> = {
  1: "b11edaad218c73f3",
  2: "cbc2e88d94df0542",
  3: "5f5b558f2baab0eb",
};

it("has another format as soon as something else is in it", async () => {
  const sources = await Promise.all(
    [
      ...["lib/page-copy.ts", "lib/authors.ts"],
      ...["post", "publication"].map(
        (model) => `document-models/${model}/v1/definition.ts`,
      ),
    ].map((path) =>
      readFile(new URL(`../../../../${path}`, import.meta.url), "utf8"),
    ),
  );
  const [copy, authors, ...models] = sources;
  const types = (text: string) => text.match(/^(export )?interface .*?^}/gms);
  const plain = JSON.stringify([types(copy), types(authors), models])
    .replace(/\/\*.*?\*\/|\/\/.*?\\n/g, "")
    .replace(/\\n|\s/g, "");
  const hash = createHash("sha256").update(plain).digest("hex").slice(0, 16);
  // If this fails: a copy on somebody's device is not what the views expect any
  // more. Let FORMAT go up, and add the new one here. If only a description has
  // changed, put the new value in the place of the old one.
  expect(FORMATS[FORMAT]).toBe(hash);
});
