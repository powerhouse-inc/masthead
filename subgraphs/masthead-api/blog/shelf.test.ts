import type { Copy } from "../publishing/copies.js";
import { day } from "../publishing/testing.js";
import { PEOPLE } from "../testing.js";
import { PATIENCE } from "./place.js";
import { isOut } from "./shelf.js";
import { createBlogWorld, type BlogWorld } from "./testing.js";

const said = (kind: string) => JSON.stringify({ kind, reason: "So." });
/** An article that is out, as the ledger has it. */
const OUT = {
  ...{ post_id: "p", round: 2, copy_number: 3, state: "known" as const },
  ...{ unsure: false, result: said("sent"), off_at: null },
};
const PLACED = { round: 2, number: 3 };

describe("an article is out", () => {
  it.each([
    ["once it is sent", {}],
    ["while it is handed over", { state: "handed", result: null }],
    ["if a person has to look", { result: said("unclear") }],
    ["while it is sent once more", { state: "ready", unsure: true }],
    [
      "if that is refused, for it was out before",
      { unsure: true, result: said("refused") },
    ],
  ])("%s", (_when, change) => {
    expect(isOut(PLACED, { ...OUT, ...change } as typeof OUT)).toBe(true);
  });

  it.each([
    ["before it is handed over", { state: "claimed", result: null }],
    ["before that is even begun", { state: "ready", result: null }],
    ["if it was refused", { result: said("refused") }],
    ["if it was stopped", { result: said("stopped") }],
    ["if it certainly wasn't sent", { result: said("not-sent") }],
    ["with nothing known of it", { result: null }],
    ["once it was taken off", { off_at: day("09:00") }],
    ["not even when it is unsure", { off_at: day("09:00"), unsure: true }],
    ["in another round", { round: 3 }],
    ["in another round that is unsure", { round: 3, unsure: true }],
    ["with another copy", { copy_number: 4 }],
  ])("but not %s", (_when, change) => {
    expect(isOut(PLACED, { ...OUT, ...change } as typeof OUT)).toBe(false);
  });

  it("but not without a row", () => {
    expect(isOut(PLACED, undefined)).toBe(false);
  });
});

describe("the blog's place", () => {
  let world: BlogWorld;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(day("08:00")) });
    vi.spyOn(console, "error").mockImplementation(() => {});
    world = await createBlogWorld();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const one = async (slug = "hello") =>
    world.articles.one((await world.blog())!, slug);
  /** Asks the place as the publisher does, with the newest copy. */
  async function publish(postId: string) {
    const row = await world.row(postId, "blog");
    const [{ copy }] = await world.ledger.copiesOf(postId, row.round);
    return world.place.publish({
      ...{ postId, publicationId: world.publicationId },
      ...{ copy: JSON.parse(copy) as Copy, since: new Date() },
    });
  }
  async function out(slug = "hello") {
    world.clock("08:00");
    const id = await world.post({ to: [["blog", "MAIN"]], slug });
    await world.at("09:00", id);
    return id;
  }

  it("changes nothing when it is asked again", async () => {
    const id = await out();
    const before = [await world.shelf.ofPost(id), await one()];
    world.clock("10:00");
    expect(await publish(id)).toMatchObject({ kind: "sent" });
    expect([await world.shelf.ofPost(id), await one()]).toEqual(before);
  });

  it("puts a changed copy in place of the other, and keeps the date", async () => {
    const id = await out();
    const row = await world.row(id, "blog");
    const [sealed] = await world.ledger.copiesOf(id, 1);
    const copy = { ...(JSON.parse(sealed.copy) as Copy), title: "Better" };
    const next = {
      ...sealed,
      id: "next",
      number: 2,
      copy: JSON.stringify(copy),
    };
    await world.ledger.seal([next]);
    world.clock("10:00");
    await world.ledger.change(row, { state: "handed", copy_number: 2 });
    // Until the place has it with all its files, nobody sees half of it.
    expect(await one()).toBeNull();
    expect(await publish(id)).toMatchObject({ kind: "sent" });
    expect(await one()).toMatchObject({
      title: "Better",
      publishedAt: new Date(day("09:00")),
      updatedAt: new Date(day("10:00")),
    });
  });

  it("is asked again while the database is down, and then a person is told", async () => {
    const id = await out();
    const [{ copy }] = await world.ledger.copiesOf(id, 1);
    const ask = (ago: number) =>
      world.place.publish({
        ...{ postId: id, publicationId: world.publicationId },
        copy: JSON.parse(copy) as Copy,
        since: new Date(Date.now() - ago),
      });
    for (const rowsOf of [
      () => Promise.reject(new Error("db: secret")),
      () => new Promise<never>(() => {}),
    ]) {
      vi.spyOn(world.ledger, "rowsOf").mockImplementation(rowsOf);
      await expect(ask(PATIENCE - 1)).rejects.toThrow();
      expect(await ask(PATIENCE)).toEqual({
        kind: "unclear",
        reason: expect.stringMatching(/couldn't put the article/) as string,
      });
    }
  });

  it("doesn't bring back what was taken off", async () => {
    const id = await out();
    await world.api.run(
      ...(["mastheadTakeOffBlog", { postId: id }, PEOPLE.editor] as const),
    );
    expect(await publish(id)).toEqual({
      kind: "refused",
      reason: expect.stringMatching(/taken off the blog/) as string,
    });
    expect(await one()).toBeNull();
  });

  it("lets no second article to an address, whatever the door let in", async () => {
    await out();
    const second = await out("other");
    const row = await world.row(second, "blog");
    const [sealed] = await world.ledger.copiesOf(second, 1);
    const copy = JSON.parse(sealed.copy) as Copy;
    copy.facts.slug = "hello";
    copy.title = "Thief";
    await world.ledger.seal([
      { ...sealed, id: "next", number: 2, copy: JSON.stringify(copy) },
    ]);
    await world.ledger.change(row, { state: "handed", copy_number: 2 });
    expect(await publish(second)).toMatchObject({ kind: "refused" });
    expect((await one())?.title).toBe("News");
  });

  it("shows a post that is published anew once that is out, and not before", async () => {
    // Its site never showed it, so somebody left it out, and it was a draft.
    const id = await out();
    const row = await world.row(id, "blog");
    await world.ledger.begin([
      {
        ...{ post_id: id, channel_id: "blog", round: 2 },
        publication_id: row.publication_id,
        delivery_id: crypto.randomUUID(),
      },
    ]);
    expect(await one()).toBeNull();
  });
});
