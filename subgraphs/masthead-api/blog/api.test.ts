import { Post } from "../../../document-models/post/index.js";
import { publicGate } from "../../../lib/blog/gate.js";
import { articlesSource } from "../../../lib/blog/source.js";
import { UnsafeAddress } from "../../../lib/safe-fetch.js";
import { blogPlace } from "../publishing/blog.js";
import { noted } from "../publishing/proof.js";
import type * as LedgerModule from "../publishing/ledger.js";
import type { Row } from "../publishing/ledger.js";
import {
  startPublishing,
  stopPublishing,
  type Host,
} from "../publishing/runtime.js";
import type { Scheduler } from "../publishing/scheduler.js";
import { day, type Place } from "../publishing/testing.js";
import { PEOPLE, refusal, testDatabase } from "../testing.js";
import { startBlog, stopBlog } from "./runtime.js";
import {
  BLOGS,
  createBlogWorld,
  SWITCHBOARD,
  type BlogWorld,
} from "./testing.js";

const { fetchPublic } = vi.hoisted(() => ({ fetchPublic: vi.fn() }));
vi.mock("../publishing/files.js", async (original) => ({
  ...(await original()),
  fetchPublic,
}));

/** What somebody else does right before the next change of a row. */
const { meanwhile } = vi.hoisted(() => ({
  meanwhile: {
    task: undefined as ((row: Row) => Promise<unknown>) | undefined,
  },
}));
vi.mock("../publishing/ledger.js", async (original) => {
  const real = await original<typeof LedgerModule>();
  const relationalLedger: typeof real.relationalLedger = (...args) => {
    const ledger = real.relationalLedger(...args);
    return {
      ...ledger,
      async change(row, to) {
        const { task } = meanwhile;
        meanwhile.task = undefined;
        await task?.(row);
        return ledger.change(row, to);
      },
    };
  };
  return { ...real, relationalLedger };
});

const { admin, editor, author, reader, stranger } = PEOPLE;
const ADDRESS = "https://blog.example.com/{slug}";
const REFRESH = "https://blog.example.com/api/masthead";

let world: BlogWorld;
let x: string;
let scheduler: Scheduler;
/** What the look at the site waits for. */
let waitFor: Promise<undefined>;
let told: { event: string; slug?: string; blog: string }[];
let trouble: string | undefined;
/** What was registered with the Switchboard, by method and path. */
let routes: Map<string, { auth?: unknown }>;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(day("08:00")) });
  vi.spyOn(console, "error").mockImplementation(() => {});
  world = await createBlogWorld();
  x = await world.channel("x");
  told = [];
  waitFor = Promise.resolve(undefined);
  trouble = undefined;
  routes = new Map();
  fetchPublic.mockImplementation((url: string) =>
    Promise.resolve({ answer: new Response("ok"), url }),
  );
  const register = (spec: {
    method: string[];
    path: string;
    auth?: unknown;
  }) => {
    const key = `${spec.method.join()} ${spec.path}`;
    if (routes.has(key)) throw new Error(`${key} is there already`);
    routes.set(key, spec);
    return { dispose: () => routes.delete(key) };
  };
  const host = {
    relationalDb: testDatabase,
    http: { baseUrl: SWITCHBOARD, route: register, nodeRoute: register },
  } as unknown as Host;
  await startBlog(host, {
    send: (_url, body) => {
      told.push(JSON.parse(body) as (typeof told)[number]);
      return Promise.resolve(200);
    },
    look: async () => {
      await waitFor;
      return trouble;
    },
  });
  world.parts.blog = blogPlace;
  scheduler = await startPublishing(host, world.parts);
});
afterEach(async () => {
  await stopPublishing();
  await stopBlog();
  expect(routes.size).toBe(0);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Routes that nobody asks. */
const unused = {
  route: () => ({ dispose: () => {} }),
  nodeRoute: () => ({ dispose: () => {} }),
};
const run = async <T>(name: string, args: object, person: string = editor) => {
  const result = await world.api.run<T>(name, { ...args }, person);
  await scheduler.idle();
  return result;
};
interface Site {
  blogAddress: string;
  feedAddress: string;
  address: string | null;
  refreshUrl: string | null;
  hasSecret: boolean | null;
  secret: string | null;
  warning: string | null;
  lastCall: {
    event: string;
    ok: boolean | null;
    problem: string | null;
  } | null;
}
const setSite = (args: object = {}, person: string = admin) =>
  run<Site>(
    "mastheadSetSite",
    { driveId: world.driveId, address: ADDRESS, refreshUrl: REFRESH, ...args },
    person,
  );
const site = (person: string = admin) =>
  run<Site>("mastheadSite", { driveId: world.driveId }, person);

async function out(to: Place[] = [["blog", "MAIN"]], slug = "hello") {
  world.clock("08:00");
  const id = await world.post({ to, slug });
  await look(id, "09:00");
  return id;
}
async function look(id: string, time: string) {
  world.clock(time);
  await scheduler.wake(id);
  await scheduler.idle();
}
const status = (id: string, channel = "blog") =>
  world.deliveryOf(id, channel).status;
const seen = (postId: string) => ({
  ...{ postId, channelId: "blog" },
  seenAt: world.deliveryOf(postId, "blog").at,
});
const read = async (slug = "hello") => {
  // Not always "the-daily": other tests have left that behind.
  const at = world.api.publication(world.driveId).slug ?? "";
  const blog = await articlesSource().blog(at);
  return blog && articlesSource().one(blog, slug);
};

it("serves the blog to everybody, and takes its routes away again", () => {
  expect([...routes].map(([key, { auth }]) => [key, auth])).toEqual([
    ["GET,HEAD media/:name", "public"],
    ["GET,HEAD blog/:blog/feed.xml", "public"],
    ["GET,HEAD blog/:blog/feed.json", "public"],
    ["GET,HEAD blog/:blog/sitemap.xml", "public"],
    ["GET,HEAD blog/:blog/:article", "public"],
    ["GET,HEAD blog/:blog", "public"],
  ]);
});

describe("the site's address", () => {
  it("is set by an admin, who sees the secret once", async () => {
    const set = await setSite();
    expect(set).toMatchObject({
      ...{ address: ADDRESS, refreshUrl: REFRESH, hasSecret: true },
      secret: expect.stringMatching(/^[\w-]{43}$/) as string,
      blogAddress: `${BLOGS}/the-daily`,
      feedAddress: `${BLOGS}/the-daily/feed.xml`,
    });
    expect((await site()).secret).toBeNull();
    // Another address keeps it.
    expect(
      await setSite({ address: "https://b.example/{slug}" }),
    ).toMatchObject({ secret: null, hasSecret: true });
    const renewed = await setSite({ newSecret: true });
    expect(renewed.secret).toMatch(/^[\w-]{43}$/);
    expect(renewed.secret).not.toBe(set.secret);
    expect(await setSite({ address: "", refreshUrl: null })).toMatchObject({
      ...{ address: null, refreshUrl: null, hasSecret: false, secret: null },
    });
  });

  it("is set with a warning if Masthead itself can't open it", async () => {
    expect(await setSite()).toMatchObject({ warning: null });
    fetchPublic.mockRejectedValueOnce(
      new UnsafeAddress("blog.example.com is a private address."),
    );
    expect(await setSite()).toMatchObject({
      address: ADDRESS,
      warning: expect.stringMatching(
        /is a private address\..*asks a person/,
      ) as string,
    });
    // Whatever else goes wrong there can pass.
    fetchPublic.mockRejectedValueOnce(new Error("connect ECONNREFUSED"));
    expect(await setSite()).toMatchObject({ warning: null });
  });

  it("is an admin's to set, and what it is called with an admin's to see", async () => {
    for (const person of [editor, author, reader, stranger]) {
      await expect(setSite({}, person)).rejects.toMatchObject({
        extensions: {
          code: expect.stringMatching(/^(?:FORBIDDEN|NOT_A_MEMBER)$/) as string,
        },
      });
    }
    await setSite();
    for (const person of [reader, stranger]) {
      await expect(site(person)).rejects.toThrow();
    }
    expect(await site(author)).toMatchObject({
      ...{ address: ADDRESS, refreshUrl: null, hasSecret: null },
      ...{ secret: null, lastCall: null },
    });
  });

  it.each([
    "https://masthead-example.com/{slug}",
    "https://slug.example/masthead-example/{slug}?ref=slug",
    "https://blog.example.com/{slug}/masthead-example",
  ])("stays as it was typed: %s", async (address) => {
    expect((await setSite({ address })).address).toBe(address);
  });

  it.each([
    ["http://blog.example.com/{slug}", /https/],
    ["https://blog.example.com/", /\{slug\}/],
    ["https://blog.example.com/{slug}/{slug}", /once/],
    ["https://{slug}.example.com/", /after the site's name/],
    ["https://ada:pw@blog.example.com/{slug}", /password/],
    ["https://blog.example.com/#{slug}", /#/],
    ["javascript:alert(1)//{slug}", /https/],
    [`https://blog.example.com/${"a".repeat(600)}/{slug}`, /longer/],
    ["{slug}", /https/],
  ])("is refused with a reason: %s", async (address, reason) => {
    await expect(setSite({ address })).rejects.toMatchObject(
      refusal("SITE_ADDRESS", reason),
    );
    expect((await site()).address).toBeNull();
  });

  it("and the one to call have to be public", async () => {
    await expect(
      setSite({ refreshUrl: "http://blog.example.com/x" }),
    ).rejects.toMatchObject(refusal("REFRESH_URL", /https/));
    await expect(
      setSite({ refreshUrl: "https://127.0.0.1/x" }),
    ).rejects.toMatchObject(refusal("REFRESH_URL", /private/));
    await expect(
      setSite({ address: "https://10.0.0.1/{slug}" }),
    ).rejects.toMatchObject(refusal("SITE_ADDRESS", /private/));
  });
});

describe("the site hears", () => {
  it("of an article that goes out and is taken down", async () => {
    await setSite();
    const id = await out();
    expect(await read()).not.toBeNull();
    await run("mastheadTakeOffBlog", { postId: id });
    expect(await read()).toBeNull();
    await vi.waitFor(() => expect(told).toHaveLength(2));
    expect(told.map(({ event, slug }) => [event, slug])).toEqual([
      ["article.published", "hello"],
      ["article.removed", "hello"],
    ]);
    expect((await site()).lastCall).toMatchObject({
      ...{ event: "article.removed", ok: true, problem: null },
    });
  });

  it("and whoever may take an article down can see whether it did", async () => {
    await setSite();
    const id = await out();
    await run("mastheadTakeOffBlog", { postId: id });
    await vi.waitFor(async () =>
      expect(await site(editor)).toMatchObject({
        ...{ refreshUrl: null, hasSecret: null, secret: null },
        lastCall: { event: "article.removed", ok: true },
      }),
    );
    expect((await site(author)).lastCall).toBeNull();
  });

  it("that the blog has another address, or is switched off and on", async () => {
    await out();
    await setSite();
    await vi.waitFor(() => expect(told).toHaveLength(1));
    const { driveId } = world;
    const settings = { driveId, slug: "the-nightly", name: "The Nightly" };
    await run("mastheadUpdateSettings", settings, admin);
    await vi.waitFor(() => expect(told).toHaveLength(2));
    expect(told.at(-1)).toMatchObject({
      ...{ event: "blog.changed", blog: "the-nightly" },
    });
    for (const [i, enabled] of [false, true].entries()) {
      const args = { driveId, id: "blog", enabled };
      await run("mastheadSetChannelEnabled", args, admin);
      await vi.waitFor(() => expect(told).toHaveLength(3 + i));
    }
    // Nobody outside sees what these change.
    await run(
      "mastheadSetChannelEnabled",
      { driveId, id: x, enabled: false },
      admin,
    );
    await run("mastheadUpdateSettings", { driveId, tagline: "New" }, admin);
    expect(new Set(told.map(({ event }) => event))).toEqual(
      new Set(["blog.changed"]),
    );
    expect(told).toHaveLength(4);
  });

  it("nothing of a publication that has published nothing", async () => {
    await setSite();
    expect(told).toEqual([]);
  });
});

describe("an article that the site doesn't show", () => {
  const stuck = async () => {
    await setSite();
    trouble = "It answers with status 403.";
    const id = await out([
      ["blog", "MAIN"],
      [x, "TEASER"],
    ]);
    await look(id, "09:10");
    expect([status(id), status(id, x)]).toEqual(["UNCLEAR", "WAITING"]);
    return id;
  };
  const actionsFor = async (postId: string) => {
    const { deliveries } = await run<{
      deliveries: Record<string, unknown>[];
    }>("mastheadDeliveries", { postId });
    return deliveries.find(({ channelId }) => channelId === "blog");
  };

  it("can be there all the same: a person says so, and the teaser goes", async () => {
    const id = await stuck();
    expect(await actionsFor(id)).toMatchObject({
      ...{ canRetry: true, canConfirm: true, canSkip: true, needsLink: true },
      where: "https://blog.example.com/hello",
    });
    // The site lets only browsers in.
    fetchPublic.mockImplementation((url: string) =>
      Promise.resolve({ answer: new Response("", { status: 403 }), url }),
    );
    await expect(
      run("mastheadConfirmDelivery", seen(id)),
    ).rejects.toMatchObject(refusal("LINK_UNSURE", /private window/));
    await run("mastheadConfirmDelivery", { ...seen(id), hasOpened: true });
    await look(id, "09:12");
    expect(world.deliveryOf(id, "blog")).toMatchObject({
      ...{ status: "SENT", url: "https://blog.example.com/hello" },
    });
    expect(status(id, x)).toBe("SENT");
    expect(world.engine.arrived[0].input.text).toBe(
      "Read https://blog.example.com/hello",
    );
    expect(await read()).not.toBeNull();
  });

  it("gets no other link than one on the site", async () => {
    const id = await stuck();
    const url = "https://elsewhere.example/hello";
    await expect(
      run("mastheadSaveLink", { ...seen(id), url }),
    ).rejects.toMatchObject(refusal("LINK", /isn't on/));
    const moved = "https://blog.example.com/2099/hello";
    await run("mastheadSaveLink", { ...seen(id), url: moved });
    expect(world.deliveryOf(id, "blog")).toMatchObject({
      ...{ status: "SENT", url: moved },
    });
  });

  it("is sent once more when the site is back", async () => {
    const id = await stuck();
    trouble = undefined;
    await run("mastheadRetryDelivery", seen(id));
    await look(id, "09:13");
    expect([status(id), status(id, x)]).toEqual(["SENT", "SENT"]);
  });

  it("is gone for everybody once somebody leaves it out", async () => {
    const id = await stuck();
    expect(await read()).not.toBeNull();
    await run("mastheadSkipDelivery", seen(id));
    // With nothing left, it is a draft again.
    expect(world.stateOf(id)).toMatchObject({
      status: "DRAFT",
      deliveries: [],
    });
    expect(await read()).toBeNull();
    await vi.waitFor(() =>
      expect(told.at(-1)).toMatchObject({ event: "article.removed" }),
    );
  });

  it("is gone before the post says so, also after a crash", async () => {
    const id = await stuck();
    world.api.beforeNextWrite(() => {
      throw new Error("the process is gone");
    });
    await expect(run("mastheadSkipDelivery", seen(id))).rejects.toThrow();
    expect(status(id)).toBe("UNCLEAR");
    expect(await read()).toBeNull();
  });
});

it("an article without a public address says what whoever runs it has to do", async () => {
  await stopPublishing();
  await stopBlog();
  const http = { baseUrl: "http://localhost:4001/api", ...unused };
  const local = { relationalDb: testDatabase, http } as unknown as Host;
  await startBlog(local);
  world.parts.blog = blogPlace;
  scheduler = await startPublishing(local, world.parts);
  const id = await out([
    ["blog", "MAIN"],
    [x, "TEASER"],
  ]);
  expect(world.deliveryOf(id, "blog")).toMatchObject({
    status: "NEEDS_ACTION",
    error: expect.stringMatching(/article is out.*PUBLIC_URL/) as string,
  });
  expect(status(id, x)).toBe("WAITING");
});

describe("an article that readers have before its site shows it", () => {
  /** On its way, since the site doesn't answer. */
  async function slow(): Promise<string> {
    await setSite();
    trouble = "It doesn't answer.";
    const id = await out([
      ["blog", "MAIN"],
      [x, "TEASER"],
    ]);
    expect([status(id), status(id, x)]).toEqual(["SENDING", "WAITING"]);
    expect(await read()).not.toBeNull();
    return id;
  }
  const takeOff = (postId: string) => run("mastheadTakeOffBlog", { postId });
  const leaveOut = (postId: string) =>
    run("mastheadSkipDelivery", seen(postId));
  /** Gone for readers and for the site, and nothing of the post goes on. */
  async function isOver(id: string) {
    expect(await read()).toBeNull();
    await vi.waitFor(() =>
      expect(told.at(-1)).toMatchObject({ event: "article.removed" }),
    );
    // Nothing is out, so people can correct it and send it again.
    expect(world.stateOf(id)).toMatchObject({
      ...{ status: "DRAFT", deliveries: [] },
      // Whoever publishes it again knows that they are asked once more.
      returnReason: expect.stringMatching(
        /^The article was taken off the blog\./,
      ) as string,
    });
    trouble = undefined;
    await look(id, "09:20");
    expect(world.stateOf(id).status).toBe("DRAFT");
    expect(await read()).toBeNull();
    expect(world.engine.tries).toEqual([]);
    expect(await world.unfinished()).not.toContain(id);
  }

  it.each([
    ["taken down", takeOff],
    ["left out", leaveOut],
  ])("can be %s at once", async (_, end) => {
    const id = await slow();
    await end(id);
    await isOver(id);
  });

  it("is never said not to be posted if the blog is switched off then", async () => {
    const id = await slow();
    await run(
      "mastheadSetChannelEnabled",
      { driveId: world.driveId, id: "blog", enabled: false },
      admin,
    );
    expect(await read()).toBeNull();
    await look(id, "09:01");
    // Readers had it for a minute, and its own site may have it still.
    expect(world.deliveryOf(id, "blog")).toMatchObject({
      status: "UNCLEAR",
      error: expect.stringMatching(/switched off/) as string,
    });
  });

  it("offers that to whoever looks at it", async () => {
    const id = await slow();
    const { deliveries } = await run<{ deliveries: object[] }>(
      "mastheadDeliveries",
      { postId: id },
    );
    expect(deliveries).toMatchObject([
      {
        channelId: "blog",
        canSkip: true,
        where: "https://blog.example.com/hello",
      },
      { channelId: x, canSkip: true },
    ]);
  });

  it("can be taken down once a person was asked, and while it is sent once more", async () => {
    const asked = await slow();
    await look(asked, "09:10");
    expect(status(asked)).toBe("UNCLEAR");
    await takeOff(asked);
    await isOver(asked);

    const again = await slow();
    await look(again, "09:10");
    await run("mastheadRetryDelivery", seen(again));
    expect(status(again)).toBe("SENDING");
    await takeOff(again);
    await isOver(again);
  });

  it.each(["on its way", "asked about"])(
    "asks once before it goes out corrected, if it was %s",
    async (when) => {
      const id = await slow();
      if (when === "asked about") await look(id, "09:10");
      await takeOff(id);
      await isOver(id);
      const who = (by: string) => ({
        ...{ by: { id: by }, at: new Date().toISOString() },
      });
      await world.api.write(
        id,
        Post.actions.editContent({ title: "Corrected", ...who(author) }),
        Post.actions.submit(who(author)),
      );
      await world.approve(id);
      await world.schedule(id, day("09:30"));
      expect(await read()).toBeNull();
      await look(id, "09:30");
      // The rule for every channel: what nobody knew needs a person's word.
      expect(world.deliveryOf(id, "blog")).toMatchObject({
        status: "UNCLEAR",
        error: expect.stringMatching(/was taken off the blog/) as string,
      });
      expect(await read()).toBeNull();
      await run("mastheadRetryDelivery", seen(id));
      await look(id, "09:31");
      expect([status(id), status(id, x)]).toEqual(["SENT", "SENT"]);
      expect((await read())?.title).toBe("Corrected");
    },
  );

  it("doesn't come back if Masthead hears from its site only then", async () => {
    await setSite();
    const answer = Promise.withResolvers<undefined>();
    waitFor = answer.promise;
    world.clock("08:00");
    const id = await world.post({ to: [["blog", "MAIN"]], slug: "hello" });
    world.clock("09:00");
    await scheduler.wake(id);
    await vi.waitFor(async () => expect(await read()).not.toBeNull());
    await world.api.run("mastheadTakeOffBlog", { postId: id }, editor);
    expect(await read()).toBeNull();
    answer.resolve(undefined);
    await scheduler.idle();
    expect(await read()).toBeNull();
    expect(world.stateOf(id).status).toBe("DRAFT");
  });

  it("can be taken down while publishing is turned off", async () => {
    const id = await slow();
    vi.stubEnv("MASTHEAD_PUBLISHING", "off");
    try {
      await stopPublishing();
      await takeOff(id);
      expect(await read()).toBeNull();
      expect(world.stateOf(id).status).toBe("DRAFT");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("stays gone if the site answers in the same moment", async () => {
    const id = await slow();
    let answer: (() => void) | undefined;
    world.parts.blog = () => ({
      async publish(article) {
        const result = await blogPlace().publish(article);
        // It has looked, and nobody knows yet what it has seen.
        await new Promise<void>((go) => (answer = go));
        return result;
      },
    });
    trouble = undefined;
    world.clock("09:01");
    await scheduler.wake(id);
    await vi.waitFor(() => expect(answer).toBeDefined());
    await world.api.run("mastheadTakeOffBlog", { postId: id }, editor);
    answer!();
    await scheduler.idle();
    await isOver(id);
  });

  it("is over for the post, too, if a crash comes in between", async () => {
    for (const end of [takeOff, leaveOut]) {
      const id = await slow();
      world.api.beforeNextWrite(() => {
        throw new Error("the process is gone");
      });
      await expect(end(id)).rejects.toThrow();
      expect(status(id)).toBe("SENDING");
      expect(await read()).toBeNull();
      expect(await world.unfinished()).toContain(id);
      await look(id, "09:01");
      await isOver(id);
    }
  });
});

describe("a row that changes while somebody takes the article down", () => {
  const ends = ["mastheadTakeOffBlog", "mastheadSkipDelivery"];

  it.each(ends)("is read again: %s", async (name) => {
    await setSite();
    trouble = "It doesn't answer.";
    const id = await out();
    // Its site has answered in this moment.
    meanwhile.task = (row) =>
      world.ledger.change(row, {
        ...{ ...noted({ kind: "sent" }), noted: true },
      });
    await run(name, seen(id));
    expect(meanwhile.task).toBeUndefined();
    expect(await read()).toBeNull();
    expect(world.stateOf(id).status).toBe("DRAFT");
  });

  it.each(ends)(
    "again and again is said, and nothing else: %s",
    async (name) => {
      await setSite();
      trouble = "It doesn't answer.";
      const id = await out();
      await stopPublishing();
      const always = async (row: Row) => {
        await world.ledger.change(row, { token: crypto.randomUUID() });
        meanwhile.task = always;
      };
      meanwhile.task = always;
      const before = world.api.snapshot();
      try {
        await expect(run(name, seen(id))).rejects.toMatchObject(
          refusal("CONFLICT", /still on the blog.*once more/),
        );
      } finally {
        meanwhile.task = undefined;
      }
      expect(world.api.snapshot()).toEqual(before);
      expect(await read()).not.toBeNull();
    },
  );
});

it("nobody can say that an article is there that isn't", async () => {
  await world.enable("blog", false);
  const id = await out();
  expect(status(id)).toBe("FAILED");
  await expect(run("mastheadConfirmDelivery", seen(id))).rejects.toMatchObject(
    refusal("INVALID", /Send it again/),
  );
  const { deliveries } = await run<{ deliveries: { canConfirm: boolean }[] }>(
    "mastheadDeliveries",
    { postId: id },
  );
  expect(deliveries[0].canConfirm).toBe(false);
});

it("whoever works in the app goes before the readers", async () => {
  const before = vi.spyOn(publicGate(), "before");
  await setSite();
  await site(author);
  expect(before).toHaveBeenCalledTimes(2);
  // A stranger could hold up all readers that way.
  await world.api.run("mastheadFeatures");
  await world.api.run("mastheadTime");
  expect(before).toHaveBeenCalledTimes(2);
});
