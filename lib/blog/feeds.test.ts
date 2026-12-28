import { jsonFeed, rssFeed, sitemap } from "./feeds.js";
import {
  article,
  BASE,
  blog,
  COVER,
  HOSTILE,
  hostileArticle,
  hostileBlog,
  xml,
} from "./testing.js";

const options = { base: BASE };
const texts = (source: string, tag: string) =>
  xml(source)
    .filter((element) => element.tag === tag)
    .map(({ text }) => text);

const items = [
  article({
    cover: COVER,
    title: "Ink & <paper>",
    updatedAt: new Date("2027-02-01T10:00:00Z"),
  }),
  article({ slug: "two", author: null, excerpt: "", tags: [] }),
];

describe("feed.xml", () => {
  const feed = rssFeed(blog(), items, options);

  it("is RSS 2.0 with the full text", () => {
    expect(xml(feed)[0]).toMatchObject({
      tag: "rss",
      attrs: { version: "2.0" },
    });
    expect(texts(feed, "title")).toEqual([
      "The Daily",
      "Ink & <paper>",
      "Hello",
    ]);
    expect(texts(feed, "link")).toEqual([
      `${BASE}/the-daily`,
      `${BASE}/the-daily/hello`,
      `${BASE}/the-daily/two`,
    ]);
    expect(texts(feed, "guid")).toEqual([
      "urn:masthead:the-daily:hello",
      "urn:masthead:the-daily:two",
    ]);
    expect(texts(feed, "pubDate")[0]).toBe("Tue, 12 Jan 2027 23:30:00 GMT");
    expect(texts(feed, "lastBuildDate")).toEqual([
      "Mon, 01 Feb 2027 10:00:00 GMT",
    ]);
    expect(texts(feed, "content:encoded")[0]).toBe(
      `<p><img src="${COVER.url}" alt="A press" width="1600" height="900"></p>\n${items[0].html}`,
    );
    expect(texts(feed, "content:encoded")[1]).toBe(items[1].html);
    expect(texts(feed, "dc:creator")).toEqual(["Ada Lovelace"]);
  });

  it("stays XML when everything is hostile", () => {
    const built = rssFeed(hostileBlog(), [hostileArticle()], options);
    expect(texts(built, "item")).toHaveLength(1);
    expect(texts(built, "title")[1]).toContain("]]> &amp; & <img");
    expect(texts(built, "link")[1]).toMatch(`${BASE}/the-daily/`);
    expect(built).not.toContain("<script");
  });

  it("has a description even without a tagline, and may be empty", () => {
    const empty = rssFeed(blog({ tagline: "" }), [], options);
    expect(texts(empty, "description")).toEqual(["The Daily"]);
    expect(texts(empty, "lastBuildDate")).toEqual([]);
  });
});

interface Feed {
  items: Record<string, unknown>[];
  [key: string]: unknown;
}

describe("feed.json", () => {
  const read = (source: string) => JSON.parse(source) as Feed;

  it("is JSON Feed 1.1", () => {
    const feed = read(jsonFeed(blog(), items, options));
    expect(feed).toMatchObject({
      version: "https://jsonfeed.org/version/1.1",
      title: "The Daily",
      home_page_url: `${BASE}/the-daily`,
      feed_url: `${BASE}/the-daily/feed.json`,
      description: "News from the workshop",
      language: "en",
    });
    expect(feed.items[0]).toEqual({
      id: "urn:masthead:the-daily:hello",
      url: `${BASE}/the-daily/hello`,
      title: "Ink & <paper>",
      summary: "A greeting.",
      content_html: items[0].html,
      image: COVER.url,
      date_published: "2027-01-12T23:30:00.000Z",
      date_modified: "2027-02-01T10:00:00.000Z",
      authors: [{ name: "Ada Lovelace" }],
      tags: ["news"],
    });
    expect(Object.keys(feed.items[1])).not.toContain("authors");
  });

  it("leaves out what isn't there", () => {
    const bare = read(
      jsonFeed(
        blog({ tagline: " " }),
        [article({ excerpt: "", markdown: "", tags: [] })],
        options,
      ),
    );
    expect(bare).not.toHaveProperty("description");
    expect(Object.keys(bare.items[0])).not.toContain("summary");
    expect(Object.keys(bare.items[0])).not.toContain("tags");
  });

  it("stays JSON with only web addresses when everything is hostile", () => {
    const built = jsonFeed(hostileBlog(), [hostileArticle()], options);
    const feed = read(built);
    expect(feed.items[0].title).toContain("<script>");
    expect(feed.items[0]).not.toHaveProperty("image");
    expect(built).not.toMatch(/"(javascript|data):/);
    expect(built.isWellFormed()).toBe(true);
  });
});

describe("the feeds", () => {
  it("have no right-to-left overrides in titles and names", () => {
    const flip = "\u202Ex";
    const flipped = article({
      title: flip,
      excerpt: flip,
      author: flip,
      tags: [flip],
      cover: { ...COVER, alt: flip },
    });
    const named = blog({ name: flip, tagline: flip });
    expect(rssFeed(named, [flipped], options)).not.toContain("\u202E");
    expect(jsonFeed(named, [flipped], options)).not.toContain("\u202E");
  });
});

describe("sitemap.xml", () => {
  it("lists the index and the articles that are at home here", () => {
    const map = sitemap(
      blog(),
      [
        ...items,
        article({ slug: "copy", canonicalUrl: "https://else.example/x" }),
      ],
      options,
    );
    expect(texts(map, "loc")).toEqual([
      `${BASE}/the-daily`,
      `${BASE}/the-daily/hello`,
      `${BASE}/the-daily/two`,
    ]);
    expect(texts(map, "lastmod")[0]).toBe("2027-02-01T10:00:00.000Z");
  });

  it("stays XML when everything is hostile", () => {
    const own = blog({
      slug: HOSTILE,
      siteAddress: "https://a.example/?x='&y={slug}",
    });
    const map = sitemap(own, [article({ slug: HOSTILE })], options);
    expect(texts(map, "loc")).toHaveLength(2);
  });
});

it("has a video in the feeds as what it is", () => {
  const url = "https://media.example/m/film.mp4";
  const cover = { ...COVER, url, mimeType: "video/mp4" };
  const rss = rssFeed(blog(), [article({ cover })], { base: BASE });
  const full = xml(rss).find(({ tag }) => tag === "content:encoded")!.text;
  expect(full).toMatch(/^<p><video [^>]*src="https:[^"]*film\.mp4"/);
  const feed = JSON.parse(
    jsonFeed(blog(), [article({ cover })], { base: BASE }),
  ) as { items: { image?: string; attachments?: object[] }[] };
  expect(feed.items[0].image).toBeUndefined();
  expect(feed.items[0].attachments).toEqual([{ url, mime_type: "video/mp4" }]);
});
