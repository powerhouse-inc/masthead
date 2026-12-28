import { createDatabase } from "../../../processors/post-index/testing-database.js";
import {
  relationalLedger,
  type Change,
  type Ledger,
  type NewRow,
  type Row,
} from "./ledger.js";
import type { Known } from "./results.js";
import { publishingTables } from "./tables.js";

const db = createDatabase();
const ledger: Ledger = relationalLedger(() => publishingTables(db));
afterAll(() => db.destroy());

let count = 0;
/** Any state, also one that nobody has proved, which the types refuse. */
const as = (to: Partial<Row>) => to as Change;
const newRow = (rest: Partial<Row> = {}) =>
  ({
    post_id: `post-${++count}`,
    channel_id: "blog",
    publication_id: "publication-1",
    round: 1,
    delivery_id: crypto.randomUUID(),
    state: "ready",
    ...rest,
  }) as NewRow;

const known = (result: Known) =>
  as({ state: "known", result: JSON.stringify(result) });
/** What a new round has of the row before. */
const FRESH = { state: "ready", unsure: false, token: null, noted: true };
const TOLD = { state: "known", noted: false, handed_at: "09", account: "@ada" };
const OPEN = { ...TOLD, unsure: true, unsure_since: "09", token: "t" };
const OUT = {
  ...{ ...TOLD, unsure: false, token: null },
  result: expect.stringMatching(/"kind":"earlier".*"at":"10"/) as string,
};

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
    const result = JSON.stringify({ kind: "refused", reason: "Too long." });
    await ledger.change(blog, as({ state: "known", result, sends: 3 }));
    await ledger.begin([{ ...again, round: 2 }]);
    expect(await ledger.rowsOf(first.post_id)).toContainEqual(
      expect.objectContaining({
        ...{ delivery_id: again.delivery_id, round: 2 },
        ...{ state: "ready", unsure: false, sends: 0 },
      }),
    );
  });

  it.each<[string, Partial<Row>, object]>([
    ["ready", {}, FRESH],
    ["claimed, and never handed over", { state: "claimed" }, FRESH],
    ["refused", known({ kind: "refused", reason: "No." }), FRESH],
    ["stopped", known({ kind: "stopped", reason: "Late." }), FRESH],
    ["handed over", { state: "handed" }, OPEN],
    ["unclear", known({ kind: "unclear", reason: "?" }), OPEN],
    ["ready for a repeat", { state: "ready", unsure: true }, OPEN],
    [
      "refused after an unclear try",
      { ...known({ kind: "refused", reason: "No." }), unsure: true },
      OPEN,
    ],
    ["out", known({ kind: "sent", at: "10" }), OUT],
    ["out, and told", known({ kind: "earlier", reason: "", at: "10" }), OUT],
  ])("begins a round after one that was %s", async (_, before, after) => {
    const { post_id, delivery_id } = newRow();
    await ledger.begin([newRow({ post_id, delivery_id })]);
    const was = { token: "t", handed_at: "09", account: "@ada", sends: 1 };
    const old = await ledger.change(
      await only(post_id),
      as({ ...was, ...before }),
    );
    const next = newRow({ post_id, round: 2, due_at: "11" });
    await ledger.begin([next]);
    const row = await only(post_id);
    expect(row).toMatchObject({ round: 2, sends: 0, due_at: "11", ...after });
    expect(row.word_at).toBeNull();
    // The engine knows it again only as long as nobody knows about it.
    expect(row.delivery_id === delivery_id).toBe(after === OPEN);
    expect(row.delivery_id === next.delivery_id).toBe(after === FRESH);
    // Whoever still has the old one changes nothing.
    expect(await ledger.change(old!, { noted: true })).toBeUndefined();
  });

  it("isn't changed by somebody who doesn't know its result yet", async () => {
    const { post_id } = newRow();
    await ledger.begin([newRow({ post_id })]);
    const row = await ledger.change(
      await only(post_id),
      known({ kind: "unclear", reason: "?" }),
    );
    await ledger.change(row!, known({ kind: "sent" }));
    expect(await ledger.change(row!, { noted: true })).toBeUndefined();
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
    row = await ledger.change(row!, as({ state: "known" }));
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
