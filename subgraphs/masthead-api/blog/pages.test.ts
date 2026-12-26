import { Publication } from "../../../document-models/publication/index.js";
import { createGate } from "../../../lib/blog/gate.js";
import { sealCursor } from "../../../lib/blog/links.js";
import { elements, xml } from "../../../lib/blog/testing.js";
import { day } from "../publishing/testing.js";
import { PEOPLE } from "../testing.js";
import { pageRoutes } from "./pages.js";
import { BLOGS, createBlogWorld, type BlogWorld } from "./testing.js";

let world: BlogWorld;
let routes: ReturnType<typeof pageRoutes>;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(day("08:00")) });
  vi.spyOn(console, "error").mockImplementation(() => {});
  world = await createBlogWorld();
  routes = pageRoutes({ articles: world.articles, base: () => BLOGS });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** What a reader gets, by the first route that fits, as the Switchboard does. */
async function get(address: string, headers: Record<string, string> = {}) {
  const url = new URL(address, `${BLOGS}/`);
  const parts = url.pathname.slice(new URL(BLOGS).pathname.length - 4);
  const asked = parts.split("/").map(decodeURIComponent);
  for (const { path, handler } of routes) {
    const names = path.split("/");
    const fits =
      names.length === asked.length &&
      names.every((name, i) => name.startsWith(":") || name === asked[i]);
    if (!fits) continue;
    const params = Object.fromEntries(
      names.flatMap((name, i) =>
        name.startsWith(":") ? [[name.slice(1), asked[i]]] : [],
      ),
    );
    return handler(new Request(url, { headers }), { params });
  }
  throw new Error(`No route for ${address}`);
}
const page = async (address: string) => {
  const answer = await get(address);
  expect(answer.status, address).toBe(200);
  return elements(await answer.text());
};
const links = (found: ReturnType<typeof elements>) =>
  found.flatMap(({ tag, attrs }) => (tag === "a" ? [attrs.href] : []));

async function out(slug: string, time = "09:00", more: object = {}) {
  world.clock("08:00");
  const id = await world.post({
    ...{ to: [["blog", "MAIN"]], slug, slotAt: day(time) },
    ...{ title: `Title of ${slug}`, body: `Text of ${slug}.`, ...more },
  });
  await world.at(time, id);
  expect(world.deliveryOf(id, "blog").status).toBe("SENT");
  return id;
}
const FEEDS = ["the-daily/feed.xml", "the-daily/feed.json"];
const ALL = ["the-daily", ...FEEDS, "the-daily/sitemap.xml"];

describe("a reader", () => {
  it("gets the index, the article and the feeds", async () => {
    await out("hello");
    expect(links(await page("the-daily"))).toContain(
      `${BLOGS}/the-daily/hello`,
    );
    const article = await page("the-daily/hello");
    expect(article.find(({ tag }) => tag === "h1")?.text).toBe(
      "Title of hello",
    );
    for (const [feed, type] of [
      ["feed.xml", "application/rss+xml"],
      ["feed.json", "application/feed+json"],
      ["sitemap.xml", "application/xml"],
    ]) {
      const answer = await get(`the-daily/${feed}`);
      expect(answer.headers.get("content-type")).toContain(type);
      expect(await answer.text()).toContain(`${BLOGS}/the-daily/hello`);
    }
    const rss = await (await get("the-daily/feed.xml")).text();
    expect(xml(rss).find(({ tag }) => tag === "item")).toBeDefined();
  });

  it("gets what was sealed under a strict policy, and once only", async () => {
    await out("hello");
    for (const address of [...ALL, "the-daily/hello"]) {
      const answer = await get(address);
      const { headers } = answer;
      expect(headers.get("content-security-policy")).toMatch(
        /^default-src 'none'/,
      );
      expect(headers.get("x-content-type-options")).toBe("nosniff");
      const etag = headers.get("etag")!;
      const again = await get(address, { "if-none-match": `W/${etag}` });
      expect(again.status, address).toBe(304);
      expect(again.headers.get("etag")).toBe(etag);
      expect(await again.text()).toBe("");
      const other = await get(address, { "if-none-match": '"other"' });
      expect(other.status).toBe(200);
    }
  });

  it("goes back in time, page by page", async () => {
    const all = Array.from({ length: 23 }, (_, i) => `a${i + 10}`);
    for (const [i, slug] of all.entries()) await out(slug, `09:${i + 10}`);
    const first = await page("the-daily");
    const older = first.find(({ attrs }) => attrs.rel === "next")!.attrs.href;
    const second = await page(older);
    const seen = [first, second].flatMap((found) =>
      links(found).flatMap((link) => /\/(a\d+)$/.exec(link)?.[1] ?? []),
    );
    expect(seen).toEqual(all.toReversed());
    expect(second.some(({ attrs }) => attrs.rel === "next")).toBe(false);
  });

  it("finds an article at the address that the blog had before", async () => {
    const move = async (slug: string) => {
      const update = Publication.actions.updateSettings({ slug });
      await world.api.write(world.publicationId, update);
      await world.reindex();
    };
    await move("the-old-one");
    await out("hello");
    await move("the-new-one");
    for (const [from, to] of [
      ["the-old-one/hello", "the-new-one/hello"],
      ["the-old-one/feed.xml", "the-new-one/feed.xml"],
      ["the-old-one", "the-new-one"],
    ]) {
      const answer = await get(from);
      expect(answer.status).toBe(301);
      expect(answer.headers.get("location")).toBe(`${BLOGS}/${to}`);
      // Somebody else may have it one day.
      expect(answer.headers.get("cache-control")).toBe("public, max-age=300");
      expect((await get(to)).status).toBe(200);
    }
  });
});

describe("nothing is", () => {
  const isNothing = async (address: string) => {
    const answer = await get(address);
    expect(answer.status, address).toBe(404);
    // It may be there in a moment.
    expect(answer.headers.get("cache-control")).toBe("no-store");
    const text = await answer.text();
    expect(text).toContain("noindex");
    return text;
  };

  it("at the address of a blog that has published nothing", async () => {
    const id = await world.post({
      ...{ to: [["blog", "MAIN"]], slug: "secret", title: "Secret plan" },
    });
    const none = await isNothing("no-such-blog");
    for (const address of [...ALL, "the-daily/secret", "the-daily/x"]) {
      expect(await isNothing(address)).toBe(none);
    }
    expect(world.stateOf(id).status).toBe("APPROVED");
  });

  it("at an address, a tag or a cursor that somebody guesses", async () => {
    await out("hello");
    const secret = { title: "Secret plan", slug: "secret" };
    world.clock("08:00");
    const steps = { to: [["blog", "MAIN"]] as const, slotAt: day("10:00") };
    await world.post({ ...steps, ...secret });
    world.clock("09:30");
    const blog = (await world.blog())!;
    const cursors = [
      ...["x", "%00", "WyJ0aGUtZGFpbHkiLCJ4Il0"],
      sealCursor(blog, `${day("09:00")} secret'`)!,
      sealCursor({ ...blog, slug: "other" }, `${day("23:00")} secret`)!,
      // One that is right, and has nothing behind it.
      sealCursor(blog, `${day("01:00")} secret`)!,
    ];
    for (const address of [
      ...["the-daily/secret", "the-daily/Hello", "the-daily/hello%00"],
      ...["the-daily/%3Cscript%3E", "the-daily/..%2Fhello"],
      ...["the-daily?tag=secret", "the-daily?tag=", "the-daily?tag=a%00"],
      `the-daily?tag=${"a".repeat(5000)}`,
      ...cursors.map((after) => `the-daily?after=${after}`),
    ]) {
      expect(await isNothing(address)).not.toMatch(/secret|script>/i);
    }
    for (const address of ALL) {
      expect(await (await get(address)).text()).not.toMatch(/secret/i);
    }
  });

  it("left of an article that was taken down", async () => {
    const id = await out("gone");
    await out("stays", "09:10");
    await world.api.run("mastheadTakeOffBlog", { postId: id }, PEOPLE.editor);
    await isNothing("the-daily/gone");
    for (const address of ALL) {
      const text = await (await get(address)).text();
      expect(text).toContain("stays");
      expect(text, address).not.toContain("gone");
    }
  });

  it("while the blog is switched off", async () => {
    await out("hello");
    await world.enable("blog", false);
    for (const address of [...ALL, "the-daily/hello"]) await isNothing(address);
  });
});

it("says that it can't right now, without a reason and not for long", async () => {
  await out("hello");
  vi.spyOn(world.articles, "blog").mockRejectedValue(new Error("db: secret"));
  const answer = await get("the-daily");
  expect(answer.status).toBe(503);
  expect(answer.headers.get("retry-after")).toBe("30");
  expect(answer.headers.get("cache-control")).toBe("no-store");
  expect(await answer.text()).not.toContain("secret");
});

it("asks to come back when too many readers are there", async () => {
  await out("hello");
  const gate = createGate({ atOnce: 1, waiting: 0 });
  routes = pageRoutes({ articles: world.articles, base: () => BLOGS, gate });
  const blog = vi.spyOn(world.articles, "blog");
  let go = () => {};
  const busy = gate.run(() => new Promise<void>((resolve) => (go = resolve)));
  for (const address of [...ALL, "the-daily/hello", "no-such-blog"]) {
    const answer = await get(address);
    expect(answer.status, address).toBe(503);
    expect(answer.headers.get("retry-after")).toBe("5");
    expect(answer.headers.get("cache-control")).toBe("no-store");
  }
  // Whoever is turned away costs nothing, and isn't a line in the log.
  expect(blog).not.toHaveBeenCalled();
  expect(console.error).not.toHaveBeenCalled();
  go();
  await busy;
  expect((await get("the-daily")).status).toBe(200);
});

it("keeps a feed small, however long the articles are", async () => {
  const body = "Word ".repeat(80_000);
  for (let i = 10; i < 18; i++) await out(`a${i}`, `09:${i}`, { body });
  const text = await (await get("the-daily/feed.json")).text();
  const { items } = JSON.parse(text) as { items: unknown[] };
  expect(items.length).toBeGreaterThanOrEqual(4);
  expect(items.length).toBeLessThan(8);
});
