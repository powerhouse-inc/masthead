import { createDatabase } from "../../../processors/post-index/testing-database.js";
import { relationalLedger, type Ledger, type NewRow } from "./ledger.js";
import { publishingTables } from "./tables.js";

const db = createDatabase();
const ledger: Ledger = relationalLedger(() => publishingTables(db));
afterAll(() => db.destroy());

let count = 0;
const newRow = (rest: Partial<NewRow> = {}): NewRow => ({
  post_id: `post-${++count}`,
  channel_id: "blog",
  publication_id: "publication-1",
  round: 1,
  delivery_id: crypto.randomUUID(),
  ...rest,
});

const only = async (postId: string) => {
  const rows = await ledger.rowsOf(postId);
  expect(rows).toHaveLength(1);
  return rows[0];
};

describe("a row", () => {
  it("is there once for each post and channel, and begins anew with a round", async () => {
    const first = newRow();
    await ledger.begin([
      first,
      newRow({ post_id: first.post_id, channel_id: "x" }),
    ]);
    const again = { ...first, delivery_id: crypto.randomUUID() };
    await ledger.begin([again]);
    const rows = await ledger.rowsOf(first.post_id);
    expect(rows).toHaveLength(2);
    const blog = rows.find((row) => row.channel_id === "blog")!;
    expect(blog).toMatchObject({ ...first, state: "ready", noted: true });
    await ledger.change(blog, { state: "known", unsure: true, sends: 3 });
    await ledger.begin([{ ...again, round: 2 }]);
    expect(await ledger.rowsOf(first.post_id)).toContainEqual(
      expect.objectContaining({
        ...{ delivery_id: again.delivery_id, round: 2 },
        ...{ state: "ready", unsure: false, sends: 0 },
      }),
    );
  });

  it("is claimed by one only", async () => {
    const { post_id } = newRow();
    await ledger.begin([newRow({ post_id })]);
    const row = await only(post_id);
    const claims = await Promise.all(
      ["a", "b", "c"].map((token) =>
        ledger.change(row, { state: "claimed", token }),
      ),
    );
    const won = claims.filter((claim) => claim !== undefined);
    expect(won).toHaveLength(1);
    expect(await only(post_id)).toEqual(won[0]);
    // Whoever has another claim in mind can't hand it over.
    const other = { ...won[0], token: "z" };
    expect(await ledger.change(other, { state: "handed" })).toBeUndefined();
    expect(await ledger.change(won[0], { state: "handed" })).toBeDefined();
  });

  it("is unfinished until its result is in the post", async () => {
    const { post_id } = newRow();
    const isOpen = async () =>
      (await ledger.unfinished()).some((row) => row.post_id === post_id);
    await ledger.begin([newRow({ post_id })]);
    expect(await isOpen()).toBe(false);
    let row = await ledger.change(await only(post_id), {
      ...{ state: "claimed", noted: false },
    });
    expect(await isOpen()).toBe(true);
    row = await ledger.change(row!, { state: "handed" });
    row = await ledger.change(row!, { state: "known" });
    expect(await isOpen()).toBe(true);
    await ledger.change(row!, { noted: true });
    expect(await isOpen()).toBe(false);
  });
});

describe("a sealed copy", () => {
  it("is never replaced, also by a try that comes through late", async () => {
    const copy = (number: number, text: string) => ({
      id: crypto.randomUUID(),
      ...{ post_id: "sealed-1", channel_id: "x", round: 1, number },
      ...{ content_hash: "h", sealed_at: "now", copy: text },
    });
    await ledger.seal([]);
    await ledger.seal([
      copy(1, "one"),
      { ...copy(1, "blog"), channel_id: "b" },
    ]);
    await ledger.seal([{ ...copy(1, "one again"), sealed_at: "later" }]);
    await ledger.seal([copy(2, "two"), { ...copy(1, "x"), round: 2 }]);
    const found = await ledger.copiesOf("sealed-1", 1);
    expect(
      found.filter((one) => one.channel_id === "x").map((one) => one.copy),
    ).toEqual(["two", "one", "one again"]);
  });
});

it("keeps files, and lists them without their bytes", async () => {
  const file = {
    ...{ name: "abc.png", post_id: "files-1", source: "src:https://a.example" },
    ...{ mime_type: "image/png", bytes: 3, width: 1, height: null },
    ...{ data: "AAAA", problem: null, at: "2026-01-01T00:00:00.000Z" },
  };
  await ledger.addFile(file);
  const { data: _, ...rest } = file;
  expect(await ledger.filesOf("files-1")).toEqual([rest]);
  expect(await ledger.file("abc.png")).toEqual(file);
  expect(await ledger.file("abd.png")).toBeUndefined();
  await ledger.dropFile("abc.png");
  expect(await ledger.filesOf("files-1")).toEqual([]);
});

it("never replaces the copy of an image", async () => {
  const [a, b] = ["a", "b"].map((name) => ({
    ...{ address: `https://a.example/${name}.png`, shown: name },
  }));
  await ledger.wantImages("images-1", []);
  await ledger.wantImages("images-1", [a, b]);
  const [first] = (await ledger.imagesOf("images-1")).filter(
    ({ shown }) => shown === "a",
  );
  expect(first).toMatchObject({ ...a, state: "wanted", name: null, tries: 0 });
  expect(await ledger.postsWantingImages()).toContain("images-1");

  const copied = { state: "copied", name: "one.png" } as const;
  expect(await ledger.changeImage(first, copied)).toMatchObject(copied);
  // Another process has fetched it, too.
  const other = { ...copied, name: "two.png" };
  expect(await ledger.changeImage(first, other)).toBeUndefined();
  expect(await ledger.changeImage(first, { state: "failed" })).toBeUndefined();
  await ledger.wantImages("images-1", [a]);
  const names = async () =>
    new Set((await ledger.imagesOf("images-1")).map(({ name }) => name));
  expect(await names()).toEqual(new Set([null, "one.png"]));
  const rows = await ledger.imagesOf("images-1");
  const second = rows.find(({ shown }) => shown === "b")!;
  await ledger.changeImage(second, { state: "failed", problem: "No." });
  expect(await ledger.postsWantingImages()).not.toContain("images-1");
});

it("holds a post for one reason at a time", async () => {
  const held = {
    ...{ post_id: "held-1", publication_id: "held", reason: "One" },
    ...{ slot_at: null, passes: true, since: "1" },
  };
  await ledger.hold(held);
  await ledger.hold({ ...held, reason: "Two", passes: false });
  expect(await ledger.heldIn("held")).toEqual([
    { ...held, reason: "Two", passes: false },
  ]);
  await ledger.letGo("held-1");
  expect(await ledger.held("held-1")).toBeUndefined();
});

it("gives up a query that never answers", async () => {
  const hanging = relationalLedger(() => new Promise(() => {}), 20);
  await expect(hanging.rowsOf("a")).rejects.toThrow("took longer than 20 ms");
  await expect(hanging.unfinished()).rejects.toThrow("took longer than 20 ms");
});
