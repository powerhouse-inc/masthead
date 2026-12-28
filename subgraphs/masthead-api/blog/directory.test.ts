import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { lookAgain } from "../../../processors/post-index/queries.js";
import { PEOPLE, refusal, testDatabase } from "../testing.js";
import { day } from "../publishing/testing.js";
import type { Host } from "../publishing/runtime.js";
import { articlesSource } from "../../../lib/blog/source.js";
import { blogPlace } from "../publishing/blog.js";
import { startBlog, stopBlog } from "./runtime.js";
import { createBlogWorld, SWITCHBOARD, type BlogWorld } from "./testing.js";

const { admin } = PEOPLE;
let world: BlogWorld;
/** The tables that readers have asked, since it was last emptied. */
const asked: string[] = [];

/** The same database, which notes each table that is read. */
const counted = {
  createNamespace: async (name: string) =>
    new Proxy(await testDatabase.createNamespace(name), {
      get(target, key) {
        const value: unknown = Reflect.get(target, key);
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          if (key === "selectFrom") asked.push(String(args[0]));
          return (value as (...all: unknown[]) => unknown).apply(target, args);
        };
      },
    }),
} as unknown as IRelationalDb;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(day("08:00")) });
  vi.spyOn(console, "error").mockImplementation(() => {});
  world = await createBlogWorld();
  const register = () => ({ dispose: () => {} });
  await startBlog({
    relationalDb: counted,
    http: { baseUrl: SWITCHBOARD, route: register, nodeRoute: register },
  } as unknown as Host);
  world.parts.blog = blogPlace;
});
afterEach(async () => {
  await stopBlog();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const named = () => `blog-${crypto.randomUUID().slice(0, 8)}`;
const settings = (args: object, driveId = world.driveId) =>
  world.api.run("mastheadUpdateSettings", { driveId, ...args }, admin);
const enable = (enabled: boolean) =>
  world.api.run(
    "mastheadSetChannelEnabled",
    { driveId: world.driveId, id: "blog", enabled },
    admin,
  );
async function out(slug = "hello") {
  world.clock("08:00");
  const id = await world.post({ to: [["blog", "MAIN"]], slug });
  await world.at("09:00", id);
  expect(world.deliveryOf(id, "blog").status).toBe("SENT");
  return id;
}
/** Where the article is found, by the blog's address. */
async function at(slug: string, article = "hello") {
  const blog = await articlesSource().blog(slug);
  const found = blog && (await articlesSource().one(blog, article));
  return found ? blog.slug : null;
}

describe("a reader", () => {
  it("costs the ledger and the article itself, and nothing else", async () => {
    const slug = named();
    await settings({ slug });
    await out();
    expect(await at(slug)).toBe(slug);
    const documents = vi.spyOn(world.api, "documents");
    asked.length = 0;
    for (let i = 0; i < 3; i++) expect(await at(slug)).toBe(slug);
    // It is asked every time, since an article can be taken down at any time.
    expect(asked).toEqual([
      ...["deliveries", "sealed", "deliveries", "sealed"],
      ...["deliveries", "sealed"],
    ]);
    expect(documents).not.toHaveBeenCalled();
  });

  it("learns nothing from how long an answer takes", async () => {
    const hidden = named();
    await settings({ slug: hidden });
    await world.post({ to: [["blog", "MAIN"]], slug: "secret" });
    await articlesSource().blog("anything");
    asked.length = 0;
    expect(await articlesSource().blog(hidden)).toBeNull();
    expect(await articlesSource().blog("no-such-blog")).toBeNull();
    // Both are the same: nothing is looked up for either.
    expect(asked).toEqual([]);
  });
});

describe("where the blog is", () => {
  it("is known anew after each change, at once", async () => {
    const [first, second] = [named(), named()];
    await settings({ slug: first });
    await out();
    expect(await at(first)).toBe(first);
    await enable(false);
    expect(await at(first)).toBeNull();
    await enable(true);
    expect(await at(first)).toBe(first);
    await settings({ slug: second });
    expect(await at(second)).toBe(second);
    await world.api.run(
      "mastheadSetSite",
      { driveId: world.driveId, address: "https://b.example/{slug}" },
      admin,
    );
    const blog = await articlesSource().blog(second);
    expect(blog?.siteAddress).toBe("https://b.example/{slug}");
  });

  it("is known after a change that didn't come through the API", async () => {
    const slug = named();
    await settings({ slug });
    await out();
    expect(await at(slug)).toBe(slug);
    await world.enable("blog", false);
    // As the index does after an operation.
    lookAgain(world.publicationId);
    expect(await at(slug)).toBeNull();
  });
});

describe("an address that the blog had before", () => {
  it("leads there, also if nothing went out under it", async () => {
    const names = [named(), named(), named(), named()];
    await settings({ slug: names[0] });
    await out();
    for (const slug of names.slice(1)) await settings({ slug });
    for (const slug of names) expect(await at(slug), slug).toBe(names[3]);
    // And back again.
    await settings({ slug: names[1] });
    for (const slug of names) expect(await at(slug), slug).toBe(names[1]);
  });

  it("is given to another publication only if that insists", async () => {
    const [old, now] = [named(), named()];
    await settings({ slug: old });
    await out();
    await settings({ slug: now });
    const other = await world.api.create(admin, { name: "Other" });
    const take = (more: object = {}) =>
      settings({ slug: old, ...more }, other.driveId);
    await expect(take()).rejects.toMatchObject(
      refusal("SLUG_USED_BEFORE", /old links/),
    );
    expect(world.api.publication(other.driveId).slug).not.toBe(old);
    expect(await at(old)).toBe(now);
    await take({ takeOver: true });
    expect(world.api.publication(other.driveId).slug).toBe(old);
    // Nothing is out there yet, so the old links are still good.
    expect(await at(old)).toBe(now);
    // Its own old ones are nobody else's.
    await settings({ slug: named() });
    await settings({ slug: now });
  });

  it("isn't chosen for a new publication", async () => {
    const word = `Paper ${crypto.randomUUID().slice(0, 6)}`;
    const slug = word.toLowerCase().replace(" ", "-");
    await settings({ slug });
    await out();
    await settings({ slug: named() });
    const { driveId } = await world.api.create(admin, { name: word });
    expect(world.api.publication(driveId).slug).toBe(`${slug}-2`);
  });

  it("is forgotten if nobody could have a link to it", async () => {
    const slug = named();
    await settings({ slug });
    await settings({ slug: named() });
    const other = await world.api.create(admin, { name: "Other" });
    await settings({ slug }, other.driveId);
    expect(world.api.publication(other.driveId).slug).toBe(slug);
  });
});
