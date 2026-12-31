import { createHmac } from "node:crypto";
import type { Copy } from "../publishing/copies.js";
import { day } from "../publishing/testing.js";
import { PEOPLE, testDatabase } from "../testing.js";
import { createCalls, lastCall, type Calls } from "./calls.js";
import { PATIENCE } from "./place.js";
import { blogTables } from "./tables.js";
import { createSites, type Sites } from "./sites.js";
import { BLOGS, createBlogWorld, type BlogWorld } from "./testing.js";

const ADDRESS = "https://blog.example.com/{slug}";
const REFRESH = "https://blog.example.com/api/masthead";

interface Received {
  url: string;
  event: string;
  slug?: string;
  body: string;
  signature: string;
}

let world: BlogWorld;
let x: string;
let sites: Sites;
let calls: Calls;
/** The site: what it was told, and what it answers. */
let received: Received[];
let answers: (() => Promise<number>)[];
let shows: (address: string) => string | undefined;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(day("08:00")) });
  vi.spyOn(console, "error").mockImplementation(() => {});
  world = await createBlogWorld();
  x = await world.channel("x");
  [received, answers] = [[], []];
  shows = () => undefined;
  sites = createSites(testDatabase);
  const make = () =>
    createCalls({
      ...{ relationalDb: testDatabase, shelf: world.shelf, sites },
      directory: world.directory,
      base: () => BLOGS,
      send: async (url, body, signature) => {
        received.push({
          ...(JSON.parse(body) as { event: string }),
          ...{ url, body, signature },
        });
        return (await answers.shift()?.()) ?? 200;
      },
      look: (address) => Promise.resolve(shows(address)),
      waits: [20, 20],
      repeats: [30, 30],
    });
  calls = make();
  world.own.site = {
    tell: (id) => calls.tell(id),
    hasCalled: (id) => calls.hasCalled(id),
    troubleAt: (address) => calls.troubleAt(address),
  };
});
afterEach(async () => {
  await calls.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function setSite(address: string | null, refreshUrl: string | null) {
  await sites.save(world.publicationId, { address, refreshUrl });
  world.own.address = address;
  world.directory.forget(world.publicationId);
}
async function due(slug: string, to: Parameters<BlogWorld["post"]>[0]["to"]) {
  world.clock("08:00");
  return world.post({ to, slug });
}
const events = () => received.map(({ event, slug }) => [event, slug]);
const status = (id: string, channel = "blog") =>
  world.deliveryOf(id, channel).status;
const secretOf = async () => (await sites.of(world.publicationId))!.secret!;

describe("a site of one's own", () => {
  it("is told at once, signed over the bytes, and is the article's address", async () => {
    await setSite(ADDRESS, REFRESH);
    const id = await due("hello", [
      ["blog", "MAIN"],
      [x, "TEASER"],
    ]);
    await world.at("09:00", id);
    await world.at("09:01", id);
    expect(received).toHaveLength(1);
    const [{ url, body, signature }] = received;
    expect(url).toBe(REFRESH);
    expect(JSON.parse(body)).toEqual({
      id: expect.any(String) as string,
      event: "article.published",
      blog: "the-daily",
      slug: "hello",
      url: "https://blog.example.com/hello",
      at: day("09:00"),
    });
    const hmac = createHmac("sha256", await secretOf()).update(body);
    expect(signature).toBe(`sha256=${hmac.digest("hex")}`);
    expect(world.deliveryOf(id, "blog")).toMatchObject({
      ...{ status: "SENT", url: "https://blog.example.com/hello" },
    });
    expect(world.engine.arrived[0].input.text).toBe(
      "Read https://blog.example.com/hello",
    );
  });

  it("is told of nothing that is private", async () => {
    await setSite(ADDRESS, REFRESH);
    const id = await due("hello", [["blog", "MAIN"]]);
    await world.at("09:00", id);
    for (const secret of [id, world.publicationId, world.driveId]) {
      expect(received[0].body).not.toContain(secret);
    }
    for (const person of Object.values(PEOPLE)) {
      expect(received[0].body).not.toContain(person);
    }
  });

  it("is told when an article is taken down, and isn't asked", async () => {
    await setSite(ADDRESS, REFRESH);
    const id = await due("hello", [["blog", "MAIN"]]);
    await world.at("09:00", id);
    const row = await world.row(id, "blog");
    await world.ledger.change(row, { off_at: day("09:05") });
    await calls.tell(id);
    await calls.tell(id);
    await calls.idle();
    expect(events()).toEqual([
      ["article.published", "hello"],
      ["article.removed", "hello"],
    ]);
  });

  it("is told once, however often it is asked for, also after a restart", async () => {
    await setSite(ADDRESS, REFRESH);
    shows = () => "There is nothing at this address.";
    const id = await due("hello", [["blog", "MAIN"]]);
    await world.at("09:00", id);
    world.restart();
    for (const time of ["09:01", "09:02", "09:03"]) await world.at(time, id);
    await calls.settle();
    await calls.idle();
    expect(events()).toEqual([["article.published", "hello"]]);
  });

  it("hears after a restart what it missed", async () => {
    await setSite(ADDRESS, REFRESH);
    const id = await due("hello", [["blog", "MAIN"]]);
    await world.at("09:00", id);
    // The process ends right after the row says so.
    const row = await world.row(id, "blog");
    await world.ledger.change(row, { off_at: day("09:05") });
    await calls.settle();
    await calls.idle();
    expect(events().at(-1)).toEqual(["article.removed", "hello"]);
  });

  it("isn't told of anything if it wants no calls", async () => {
    await setSite(ADDRESS, null);
    const id = await due("hello", [["blog", "MAIN"]]);
    await world.at("09:00", id);
    expect(received).toEqual([]);
    expect(status(id)).toBe("SENT");
    // One that begins to want them hears of all at once, and not one by one.
    await setSite(ADDRESS, REFRESH);
    await calls.changed(world.publicationId);
    await calls.settle();
    await calls.idle();
    expect(events()).toEqual([["blog.changed", undefined]]);
  });
});

describe("a site that doesn't answer the call", () => {
  it("is called three times, and nothing waits for it", async () => {
    await setSite(ADDRESS, REFRESH);
    answers = [500, 404, 302].map((code) => () => Promise.resolve(code));
    const id = await due("hello", [
      ["blog", "MAIN"],
      [x, "TEASER"],
    ]);
    await world.at("09:00", id);
    // The first one failed, and the article is there all the same.
    expect(status(id)).toBe("SENT");
    await vi.waitFor(() => expect(received).toHaveLength(3));
    await calls.idle();
    await calls.settle();
    expect(received).toHaveLength(3);
    expect(new Set(received.map(({ body }) => body)).size).toBe(1);
    expect(await lastCall(testDatabase, world.publicationId)).toMatchObject({
      ...{ event: "article.published", tries: 3, next_at: null },
      problem: expect.stringMatching(/leads to another address/) as string,
    });
  });

  it("holds up no reader, and its own later calls only until it has answered", async () => {
    await setSite(ADDRESS, REFRESH);
    let go = () => {};
    answers = [() => new Promise((resolve) => (go = () => resolve(200)))];
    const [a, b] = [
      await due("a", [["blog", "MAIN"]]),
      await due("b", [["blog", "MAIN"]]),
    ];
    world.clock("09:00");
    for (const id of [a, b]) await world.publisher.look(id);
    await vi.waitFor(() => expect(received).toHaveLength(1));
    await vi.waitFor(async () => {
      const blog = (await world.blog())!;
      const { items } = await world.articles.list(blog, { first: 5 });
      expect(items.map(({ slug }) => slug)).toEqual(["b", "a"]);
    });
    expect([status(a), status(b)]).toEqual(["SENDING", "SENDING"]);
    go();
    await world.publisher.idle();
    await calls.idle();
    for (const id of [a, b]) await world.at("09:01", id);
    expect([status(a), status(b)]).toEqual(["SENT", "SENT"]);
    expect(events().map(([, slug]) => slug)).toEqual(["a", "b"]);
  });
});

describe("the calls", () => {
  /** Calls that wait, as many as given, for a publication with a site. */
  async function waiting(publicationId: string, count: number) {
    const refreshUrl = `https://${publicationId}.example/`;
    await sites.save(publicationId, { address: null, refreshUrl });
    const db = await blogTables(testDatabase);
    const at = new Date().toISOString();
    await db
      .insertInto("calls")
      .values(
        Array.from({ length: count }, (_, i) => ({
          ...{ id: crypto.randomUUID(), publication_id: publicationId },
          ...{ post_id: null, event: "blog.changed", tries: 0, problem: null },
          ...{ made_at: at, next_at: at, tried_at: null },
          body: JSON.stringify({ event: publicationId, slug: String(i) }),
        })),
      )
      .execute();
  }

  it("to one site go one after the other, and hold up no other site", async () => {
    let [going, most] = [0, 0];
    const slowly = () =>
      new Promise<number>((go) => {
        most = Math.max(most, ++going);
        setTimeout(() => {
          going--;
          go(200);
        }, 15);
      });
    answers = Array.from({ length: 63 }, () => slowly);
    await waiting("slow", 60);
    await waiting("other", 3);
    await calls.settle();
    await vi.waitFor(() =>
      expect(received.filter(({ event }) => event === "other")).toHaveLength(3),
    );
    expect(
      received.filter(({ event }) => event === "slow").length,
    ).toBeLessThan(15);
    // One to each of them.
    expect(most).toBe(2);
    await calls.idle();
    expect(received).toHaveLength(63);
  });

  it("of an article that is gone go on for a day, and of others only three times", async () => {
    await setSite(ADDRESS, REFRESH);
    const id = await due("hello", [["blog", "MAIN"]]);
    await world.at("09:00", id);
    received.length = 0;
    answers = [500, 500, 500, 500].map((code) => () => Promise.resolve(code));
    const row = await world.row(id, "blog");
    await world.ledger.change(row, { off_at: day("09:05") });
    await calls.tell(id);
    await vi.waitFor(() => expect(received).toHaveLength(4));
    const { publicationId } = world;
    await vi.waitFor(async () =>
      expect(await lastCall(testDatabase, publicationId)).toMatchObject({
        ...{ event: "article.removed", next_at: null, problem: null, tries: 5 },
      }),
    );
    expect(new Set(received.map(({ body }) => body)).size).toBe(1);
  });
});

describe("a site that doesn't show the article", () => {
  const MAIN_AND_TEASER = () =>
    [
      ["blog", "MAIN"],
      [x, "TEASER"],
    ] as const;

  it("holds back the teaser, and nothing else", async () => {
    await setSite(ADDRESS, REFRESH);
    shows = () => "There is nothing at this address.";
    const own = await world.channel("webhook");
    const id = await due("hello", [
      ...MAIN_AND_TEASER(),
      [own, "POST", { text: "Own words" }],
    ]);
    await world.at("09:00", id);
    expect(status(id)).toBe("SENDING");
    expect(status(id, x)).toBe("WAITING");
    expect(status(id, own)).toBe("SENT");
    // The site itself has to find it, and so does everybody else.
    expect(
      await world.articles.one((await world.blog())!, "hello"),
    ).not.toBeNull();
    shows = () => undefined;
    await world.at("09:04", id);
    await world.at("09:05", id);
    expect([status(id), status(id, x)]).toEqual(["SENT", "SENT"]);
  });

  it("is a person's to look at after ten minutes, and readers keep the article", async () => {
    await setSite(ADDRESS, REFRESH);
    shows = () => "It doesn't open for Masthead.";
    const id = await due("hello", MAIN_AND_TEASER());
    await world.at("09:00", id);
    await world.at("09:09", id);
    expect(status(id)).toBe("SENDING");
    await world.at("09:10", id);
    expect(world.deliveryOf(id, "blog")).toMatchObject({
      status: "UNCLEAR",
      error: expect.stringMatching(
        /^The article is out, but your site doesn't show it at https:\/\/blog\.example\.com\/hello\. It doesn't open for Masthead\. .*say that it is there/,
      ) as string,
    });
    expect(status(id, x)).toBe("WAITING");
    const read = async () => {
      const blog = await world.blog();
      return blog && world.articles.one(blog, "hello");
    };
    expect(await read()).not.toBeNull();

    // Sent again: it never leaves the readers, and keeps its date.
    shows = () => undefined;
    await world.says(id, "blog", "QUEUED");
    expect(await read()).not.toBeNull();
    await world.at("09:40", id);
    await world.at("09:41", id);
    expect([status(id), status(id, x)]).toEqual(["SENT", "SENT"]);
    expect((await read())?.publishedAt).toEqual(new Date(day("09:00")));
    expect(events()).toEqual([["article.published", "hello"]]);
  });

  it("is no matter any more once an admin has taken its address away", async () => {
    await setSite(ADDRESS, null);
    shows = () => "It doesn't answer.";
    const id = await due("hello", MAIN_AND_TEASER());
    await world.at("09:00", id);
    await setSite(null, null);
    await world.at("09:01", id);
    expect(world.deliveryOf(id, "blog")).toMatchObject({
      ...{ status: "SENT", url: `${BLOGS}/the-daily/hello` },
    });
  });

  it("is asked for ten minutes from when the article went out", async () => {
    await setSite(ADDRESS, null);
    shows = () => "It doesn't answer.";
    const id = await due("hello", [["blog", "MAIN"]]);
    await world.at("09:00", id);
    const [{ copy }] = await world.ledger.copiesOf(id, 1);
    const ask = (ago: number) =>
      world.place.publish({
        ...{ postId: id, publicationId: world.publicationId },
        copy: JSON.parse(copy) as Copy,
        since: new Date(Date.now() - ago),
      });
    expect(await ask(PATIENCE - 1)).toEqual({ kind: "running" });
    expect((await ask(PATIENCE)).kind).toBe("unclear");
  });
});

it("a step that never ends is given up, and asked for again", async () => {
  await setSite(ADDRESS, null);
  const id = await due("hello", [["blog", "MAIN"]]);
  world.own.site = {
    ...world.own.site,
    troubleAt: () => new Promise(() => {}),
  };
  await world.at("09:00", id);
  expect(status(id)).toBe("SENDING");
  world.own.site.troubleAt = () => Promise.resolve(undefined);
  await world.at("09:01", id);
  expect(status(id)).toBe("SENT");
});
