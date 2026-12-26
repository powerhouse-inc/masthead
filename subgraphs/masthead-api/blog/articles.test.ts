import { Publication } from "../../../document-models/publication/index.js";
import { PEOPLE } from "../testing.js";
import { day, unclear } from "../publishing/testing.js";
import { BLOGS, createBlogWorld, MEDIA, type BlogWorld } from "./testing.js";

let world: BlogWorld;
let x: string;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(day("08:00")) });
  vi.spyOn(console, "error").mockImplementation(() => {});
  world = await createBlogWorld();
  x = await world.channel("x");
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const slugs = async (options: { first?: number; tag?: string } = {}) => {
  const blog = await world.blog();
  if (!blog) return null;
  const { items } = await world.articles.list(blog, { first: 50, ...options });
  return items.map(({ slug }) => slug);
};
const one = async (slug: string) => {
  const blog = await world.blog();
  return blog && world.articles.one(blog, slug);
};
/** An article that went out at the time. */
async function out(slug: string, time = "09:00", more: object = {}) {
  const id = await world.post({
    ...{ to: [["blog", "MAIN"]], slug, slotAt: day(time), title: slug },
    ...more,
  });
  await world.at(time, id);
  expect(world.deliveryOf(id, "blog")).toMatchObject({
    ...{ status: "SENT", url: `${BLOGS}/the-daily/${slug}` },
  });
  return id;
}
const takeOff = (postId: string) =>
  world.api.run("mastheadTakeOffBlog", { postId }, PEOPLE.editor);

describe("before anything is out", () => {
  it("nobody learns that there is a blog, or a post", async () => {
    const id = await world.post({ to: [["blog", "MAIN"]], slug: "secret" });
    expect(await world.blog()).toBeNull();
    await world.at("08:59", id);
    expect(await world.blog()).toBeNull();
  });

  it("a waiting post shows nowhere beside one that is out", async () => {
    await out("first");
    const id = await world.post({
      ...{ to: [["blog", "MAIN"]], slug: "secret", slotAt: day("10:00") },
      steps: [],
    });
    await world.at("09:59", id);
    expect(await slugs()).toEqual(["first"]);
    expect(await one("secret")).toBeNull();
    await world.at("10:00", id);
    expect(await slugs()).toEqual(["secret", "first"]);
  });
});

describe("an article", () => {
  it("is what was sealed, with nothing of who made it but a name", async () => {
    await out("hello", "09:00", {
      ...{ title: "Hello", body: "Some *news*." },
    });
    const article = await one("hello");
    expect(article).toEqual({
      ...{ slug: "hello", title: "Hello", excerpt: "", text: "Some news." },
      ...{ html: "<p>Some <em>news</em>.</p>\n", markdown: "Some *news*." },
      ...{ tags: [], cover: null, author: "Bo", canonicalUrl: null },
      publishedAt: new Date(day("09:00")),
      updatedAt: new Date(day("09:00")),
    });
  });

  it("stays as it was sealed, whatever its document says later", async () => {
    const id = await out("hello", "09:00", { title: "Approved" });
    const { header } = world.api
      .documents("masthead/post")
      .find((post) => post.header.id === id)!;
    world.api.addDocument(world.driveId, {
      ...world.api.documents("masthead/post").find((p) => p.header.id === id)!,
      header,
      state: { global: { title: "Changed past the door" } },
    } as never);
    expect((await one("hello"))?.title).toBe("Approved");
  });

  it("shows its images under names that lead to no other channel", async () => {
    await out("pictures", "09:00", {
      body: "A ![cat](https://a.example/cat.png) here.",
    });
    const article = await one("pictures");
    const [, name] = /media\/([\w-]{24}\.png)"/.exec(article!.html)!;
    expect(article!.html).toContain(`src="${MEDIA}/${name}"`);
    expect(article!.markdown).toContain(`](${MEDIA}/${name})`);
    const { file } = (await world.shelf.fileFor(name))!;
    expect(file).not.toBe(name);
    expect(JSON.stringify(article)).not.toContain(file);
    expect(JSON.stringify(article)).not.toMatch(/a\.example|\.invalid/);
  });

  it("that is a copy names its main place as the canonical one", async () => {
    const dev = await world.channel("dev");
    world.engine.fate = () => ({
      arrives: true,
      says: { kind: "sent", url: "https://dev.example/post" },
    });
    const id = await world.post({
      to: [
        [dev, "MAIN"],
        ["blog", "COPY"],
      ],
      slug: "copied",
    });
    await world.at("09:00", id);
    await world.at("09:01", id);
    expect(await one("copied")).toMatchObject({
      canonicalUrl: "https://dev.example/post",
    });
  });
});

describe("an article that was taken down", () => {
  it("is gone at once, everywhere, and leaves the blog", async () => {
    const id = await out("gone", "09:00", {
      body: "![cat](https://a.example/cat.png)",
    });
    await out("stays", "09:10");
    const [, name] = /media\/([\w-]+\.png)/.exec((await one("gone"))!.html)!;
    await takeOff(id);
    expect(await one("gone")).toBeNull();
    expect(await slugs()).toEqual(["stays"]);
    expect(await world.shelf.outOfPost(id)).toBeUndefined();
    // The name is still known, and leads to an article that isn't out.
    expect((await world.shelf.fileFor(name))?.post_id).toBe(id);
    const blog = (await world.blog())!;
    expect(await world.articles.outline(blog)).toHaveLength(1);
  });

  it("is gone before its document says so", async () => {
    const id = await out("gone");
    world.api.beforeNextWrite(() => {
      throw new Error("the process is gone");
    });
    await expect(takeOff(id)).rejects.toThrow();
    expect(world.stateOf(id).offBlogAt).toBeNull();
    expect(await one("gone")).toBeNull();
  });

  it("isn't hinted at by a further page", async () => {
    const [a] = [await out("a", "09:00"), await out("b", "09:10")];
    await takeOff(a);
    const blog = (await world.blog())!;
    const page = await world.articles.list(blog, { first: 1 });
    expect(page).toMatchObject({ items: [{ slug: "b" }], next: null });
    expect(await world.articles.tags(blog)).toEqual([]);
  });

  it("leaves an empty blog when it was the last", async () => {
    await takeOff(await out("only"));
    expect(await world.blog()).toMatchObject({ slug: "the-daily" });
    expect(await slugs()).toEqual([]);
  });
});

describe("the blog", () => {
  it("is gone while it is switched off", async () => {
    await out("hello");
    await world.enable("blog", false);
    expect(await world.blog()).toBeNull();
    await world.enable("blog", true);
    expect(await slugs()).toEqual(["hello"]);
  });

  it("is called what it was when an article last went out", async () => {
    await out("hello");
    const rename = Publication.actions.updateSettings({ name: "Not yet out" });
    await world.api.write(world.publicationId, rename);
    expect((await world.blog())?.name).toBe("The Daily");
    await out("next", "10:00");
    expect((await world.blog())?.name).toBe("Not yet out");
  });

  it("is still found at an address that it had before", async () => {
    const move = async (slug: string) => {
      const update = Publication.actions.updateSettings({ slug });
      await world.api.write(world.publicationId, update);
      await world.reindex();
    };
    // Other tests have had "the-daily".
    await move("the-morning");
    const id = await world.post({ to: [["blog", "MAIN"]], slug: "hello" });
    await world.at("09:00", id);
    await move("the-nightly");
    const blog = await world.articles.blog("the-morning");
    expect(blog?.slug).toBe("the-nightly");
    expect(await world.articles.one(blog!, "hello")).not.toBeNull();
    // Nothing went out there, so nobody was ever told of it.
    await move("the-weekly");
    expect(await world.articles.blog("the-nightly")).toBeNull();
  });

  it.each(["", "The-Daily", "the-daily\0", "../x", "-", "a".repeat(9999)])(
    "isn't at %j",
    async (slug) => {
      await out("hello");
      expect(await world.articles.blog(slug)).toBeNull();
      expect(await one(slug)).toBeNull();
    },
  );
});

describe("a list", () => {
  it("goes on where the page before has ended, also at the same time", async () => {
    const ids = [];
    for (const slug of ["a", "b", "c", "d", "e"]) {
      ids.push(await world.post({ to: [["blog", "MAIN"]], slug }));
    }
    for (const id of ids) await world.at("09:00", id);
    await takeOff(ids[2]);
    const blog = (await world.blog())!;
    const seen: string[] = [];
    let after: string | undefined;
    do {
      const page = await world.articles.list(blog, { first: 2, after });
      expect(page.items.length).toBeGreaterThan(0);
      seen.push(...page.items.map(({ slug }) => slug));
      after = page.next ?? undefined;
    } while (after);
    expect(seen).toEqual(["e", "d", "b", "a"]);
  });

  it("has nothing for a cursor that somebody made up", async () => {
    await out("a");
    const blog = (await world.blog())!;
    for (const after of [
      ...["", "x", "a", "2099-01-05 a", "9999", "2099-13-05T09:00:00.000Z a"],
      ...["2099-01-05T10:00:00.000Z a b", "2099-01-05T10:00:00.000Z A\0"],
      "2099-01-05T10:00:00.000Z ' or 1=1",
    ]) {
      const page = await world.articles.list(blog, { first: 5, after });
      expect(page, after).toEqual({ items: [], next: null });
    }
    // A made-up time is only compared with, and says nothing of what waits.
    const id = await world.post({ to: [["blog", "MAIN"]], slug: "waits" });
    const after = `${day("23:00")} waits`;
    const { items } = await world.articles.list(blog, { first: 5, after });
    expect(items.map(({ slug }) => slug)).toEqual(["a"]);
    expect(world.stateOf(id).status).toBe("APPROVED");
  });

  it("has nothing for a tag that no article has", async () => {
    await out("a");
    for (const tag of ["", "news", "a\0", "x".repeat(300)]) {
      expect(await slugs({ tag })).toEqual([]);
    }
  });
});

describe("the main place", () => {
  it("is out for its teaser, which gets the address", async () => {
    const id = await world.post({
      to: [
        ["blog", "MAIN"],
        [x, "TEASER"],
      ],
      slug: "main",
    });
    await world.at("09:00", id);
    await world.at("09:01", id);
    expect(world.engine.arrived.map(({ input }) => input.text)).toEqual([
      `Read ${BLOGS}/the-daily/main`,
    ]);
  });

  it("goes on another place's trouble without an effect", async () => {
    world.engine.fate = () => unclear(true);
    const id = await world.post({
      to: [
        ["blog", "MAIN"],
        [x, "POST", { text: "Own words" }],
      ],
      slug: "main",
    });
    await world.at("09:00", id);
    expect(world.deliveryOf(id, x).status).toBe("UNCLEAR");
    expect(await one("main")).not.toBeNull();
  });

  it("is refused while the blog is off, and shows once it is sent again", async () => {
    const id = await world.post({ to: [["blog", "MAIN"]], slug: "main" });
    await world.enable("blog", false);
    await world.at("09:00", id);
    expect(world.deliveryOf(id, "blog").status).toBe("FAILED");
    await world.enable("blog", true);
    // Nobody has said yet that it may go.
    expect(await world.blog()).toBeNull();
    await world.says(id, "blog", "QUEUED");
    await world.at("09:20", id);
    expect(await one("main")).toMatchObject({
      publishedAt: new Date(day("09:20")),
    });
  });
});
