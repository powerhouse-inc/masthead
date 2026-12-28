import { sha256 } from "@noble/hashes/sha2.js";
import { openCursor } from "./links.js";
import { articlePage, headers, indexPage, notFoundPage } from "./pages.js";
import {
  article,
  BASE,
  blog,
  COVER,
  elements,
  HOSTILE,
  hostileArticle,
  hostileBlog,
  type Element,
} from "./testing.js";

const options = { base: BASE };
const all = (page: string, tag: string) =>
  elements(page).filter((element) => element.tag === tag);
const meta = (page: string, key: string) =>
  all(page, "meta").find(
    ({ attrs }) => attrs.name === key || attrs.property === key,
  )?.attrs.content;
const link = (page: string, rel: string) =>
  all(page, "link").filter(({ attrs }) => attrs.rel === rel);
const headingsOf = (page: string) =>
  elements(page)
    .filter(({ tag }) => /^h[1-6]$/.test(tag))
    .map(({ tag }) => Number(tag[1]));
const jsonLd = (page: string) =>
  JSON.parse(all(page, "script")[0].text) as Record<string, unknown>;

/** What every page must be, whatever it is made of. */
function expectSound(page: string) {
  expect(page.startsWith("<!DOCTYPE html>")).toBe(true);
  const found: Element[] = elements(page);
  for (const { tag, attrs } of found) {
    expect(["iframe", "object", "embed", "base", "form", "svg"]).not.toContain(
      tag,
    );
    if (tag === "script")
      expect(attrs).toEqual({ type: "application/ld+json" });
    for (const [name, value] of Object.entries(attrs)) {
      expect(name).not.toMatch(/^on|^srcdoc$|^http-equiv$/);
      if (name === "style")
        expect(value).toMatch(/^text-align:(left|center|right)$/);
      if (name === "href" || name === "src") {
        const icon = tag === "link" && attrs.rel === "icon";
        expect(value).toMatch(
          icon ? /^data:image\/svg\+xml,/ : /^(https?:|mailto:|#)/,
        );
      }
    }
    if (tag === "img") expect(attrs).toHaveProperty("alt");
  }
  expect(found.filter(({ tag }) => tag === "h1")).toHaveLength(1);
  expect(found.filter(({ tag }) => tag === "title")).toHaveLength(1);
  expect(found.filter(({ tag }) => tag === "style")).toHaveLength(1);
  const levels = headingsOf(page);
  expect(levels[0]).toBe(1);
  levels.forEach((level, i) => {
    if (i > 0) expect(level - levels[i - 1]).toBeLessThanOrEqual(1);
  });
  // Nothing in the style sheet is fetched.
  expect(all(page, "style")[0].text).not.toMatch(/url\((?!data:)|@import/);
}

describe("an article's page", () => {
  const page = articlePage(
    blog(),
    article({ cover: COVER, title: 'Ink & "paper" <1>' }),
    options,
  );

  it("is sound", () => expectSound(page));

  it("says what it is in its head", () => {
    expect(all(page, "html")[0].attrs).toEqual({ lang: "en", dir: "ltr" });
    expect(all(page, "title")[0].text).toBe('Ink & "paper" <1> – The Daily');
    expect(meta(page, "description")).toBe("A greeting.");
    expect(link(page, "canonical")[0].attrs.href).toBe(
      `${BASE}/the-daily/hello`,
    );
    expect(meta(page, "og:type")).toBe("article");
    expect(meta(page, "og:title")).toBe('Ink & "paper" <1>');
    expect(meta(page, "og:url")).toBe(`${BASE}/the-daily/hello`);
    expect(meta(page, "og:image")).toBe(COVER.url);
    expect(meta(page, "og:image:alt")).toBe("A press");
    expect(meta(page, "twitter:card")).toBe("summary_large_image");
    expect(link(page, "alternate").map(({ attrs }) => attrs.href)).toEqual([
      `${BASE}/the-daily/feed.xml`,
      `${BASE}/the-daily/feed.json`,
    ]);
    expect(jsonLd(page)).toMatchObject({
      "@type": "Article",
      headline: 'Ink & "paper" <1>',
      image: [COVER.url],
      datePublished: "2027-01-12T23:30:00.000Z",
      author: { "@type": "Person", name: "Ada Lovelace" },
      mainEntityOfPage: `${BASE}/the-daily/hello`,
    });
  });

  it("dates in the publication's time zone and language", () => {
    expect(all(page, "time")[0].text).toBe("January 13, 2027");
    const german = articlePage(
      blog({ language: "de", timezone: "America/New_York" }),
      article({ updatedAt: new Date("2027-02-01T12:00:00Z") }),
      options,
    );
    expect(all(german, "time").map(({ text }) => text)).toEqual([
      "12. Januar 2027",
      "1. Februar 2027",
    ]);
    expect(german).toContain("Von <bdi>Ada Lovelace</bdi>");
    expect(german).toContain("Aktualisiert am");
  });

  it("speaks English in any other language, and says so", () => {
    const french = articlePage(blog({ language: "fr" }), article(), options);
    expect(all(french, "time")[0].text).toBe("13 janvier 2027");
    const footer = all(french, "footer")[0];
    expect(footer.attrs.lang).toBe("en");
    expect(footer.text).toContain("All articles");
  });

  it.each([
    ["zz", "zz"],
    ["tlh", "tlh"],
    ["not a language", "en"],
  ])("writes dates and words in English for %s", (language, lang) => {
    const built = articlePage(
      blog({ language, timezone: "Nowhere/City" }),
      article(),
      options,
    );
    expect(all(built, "html")[0].attrs.lang).toBe(lang);
    expect(all(built, "time")[0].text).toBe("January 12, 2027");
    const { lang: own = lang } = all(built, "time")[0].attrs;
    expect(own).toBe("en");
    expect(all(built, "footer")[0].text).toContain("All articles");
  });

  it("has no right-to-left overrides in titles and names", () => {
    const flip = (text: string) => `\u202E${text}\u202D`;
    const flipped = article({
      title: flip("t"),
      excerpt: flip("e"),
      author: flip("a"),
      tags: [flip("g")],
      cover: { ...COVER, alt: flip("c") },
    });
    const named = blog({ name: flip("n"), tagline: flip("l") });
    for (const built of [
      articlePage(named, flipped, options),
      indexPage(
        named,
        { items: [flipped], next: null },
        { ...options, tags: [{ tag: flip("g"), count: 1 }] },
      ),
      indexPage(
        named,
        { items: [], next: null },
        { ...options, tag: flip("g") },
      ),
      notFoundPage(named, options),
    ]) {
      // Also not as part of an address, where it is only letters.
      expect(built).not.toMatch(/[\u202D\u202E]/);
    }
  });

  it("reads from the right in a language that does", () => {
    const hebrew = articlePage(blog({ language: "he" }), article(), options);
    expect(all(hebrew, "html")[0].attrs.dir).toBe("rtl");
  });

  it("points to the main place as canonical", () => {
    const canonicalUrl = "https://x.substack.com/p/hello";
    const copy = articlePage(blog(), article({ canonicalUrl }), options);
    expect(link(copy, "canonical")[0].attrs.href).toBe(canonicalUrl);
    expect(meta(copy, "og:url")).toBe(canonicalUrl);
  });

  it("points to the site when there is one", () => {
    const own = blog({ siteAddress: "https://blog.example.com/{slug}" });
    const built = articlePage(own, article(), options);
    expect(link(built, "canonical")[0].attrs.href).toBe(
      "https://blog.example.com/hello",
    );
  });

  it("keeps the headings in order, whatever the text starts with", () => {
    const built = articlePage(
      blog(),
      article({ markdown: "### a\n\n# b\n\n#### c\n\n## d\n\n###### e" }),
      options,
    );
    expect(headingsOf(built)).toEqual([1, 2, 2, 3, 3, 4]);
  });

  it("lets tables and code scroll by keyboard", () => {
    const built = articlePage(
      blog(),
      article({ markdown: "|a|\n|:-:|\n|b|\n\n    code" }),
      options,
    );
    expect(
      all(built, "div").filter(({ attrs }) => attrs.tabindex === "0"),
    ).toHaveLength(1);
    expect(all(built, "pre")[0].attrs.tabindex).toBe("0");
    expectSound(built);
  });

  it("does without a cover, author, tags and excerpt", () => {
    const bare = articlePage(
      blog(),
      article({ author: null, tags: [], excerpt: "", title: "" }),
      options,
    );
    expectSound(bare);
    expect(all(bare, "img")).toEqual([]);
    expect(meta(bare, "description")).toBe("Hello there. More Text.");
    expect(meta(bare, "twitter:card")).toBe("summary");
    expect(all(bare, "h1")[0].text).toBe("Untitled");
  });

  it("shortens a long text to a description", () => {
    const long = articlePage(
      blog(),
      article({ excerpt: "", markdown: "word ".repeat(100) }),
      options,
    );
    expect(meta(long, "description")!.length).toBeLessThanOrEqual(161);
    expect(meta(long, "description")).toMatch(/word…$/);
  });

  it("lets nothing hostile out", () => {
    const hostile = articlePage(hostileBlog(), hostileArticle(), options);
    expectSound(hostile);
    expect(all(hostile, "script")).toHaveLength(1);
    // Only the image in the text, with the address a browser would fetch.
    expect(all(hostile, "img").map(({ attrs }) => attrs.src)).toEqual([
      "https://e.example/i.png%22onerror=%22b",
    ]);
    expect(all(hostile, "h1")[0].text).toContain("</title></style>");
    expect(jsonLd(hostile).headline).toContain("</script>");
    expect(all(hostile, "script")[0].text).not.toContain("<");
    expect(link(hostile, "canonical")[0].attrs.href).toMatch(
      `${BASE}/the-daily/`,
    );
    for (const char of ["\u0000", "\u0008", "\u000b", "\uFFFE"]) {
      expect(hostile).not.toContain(char);
    }
    expect(hostile.isWellFormed()).toBe(true);
  });
});

describe("the index", () => {
  const items = [
    article({ slug: "one", title: "One", cover: COVER }),
    article({ slug: "two", title: "Two", tags: ["paper"] }),
  ];
  const page = indexPage(blog(), { items, next: "two" }, options);

  it("is sound", () => expectSound(page));

  it("has the publication as its heading, and the articles below", () => {
    expect(all(page, "h1")[0].text.trim()).toBe("The Daily");
    expect(all(page, "h2").map(({ text }) => text.trim())).toEqual([
      "One",
      "Two",
    ]);
    expect(all(page, "title")[0].text).toBe("The Daily");
    expect(meta(page, "description")).toBe("News from the workshop");
    expect(meta(page, "og:type")).toBe("website");
    expect(link(page, "canonical")[0].attrs.href).toBe(`${BASE}/the-daily`);
    expect(all(page, "script")).toEqual([]);
    expect(all(page, "img").map(({ attrs }) => attrs.alt)).toEqual(["A press"]);
  });

  it("makes a long word in the name smaller, to keep it whole", () => {
    const long = blog({ name: "Die Werkstattzeitung" });
    const built = indexPage(long, { items, next: null }, options);
    expect(all(built, "h1")[0].attrs.class).toBe("name long");
    expect(all(page, "h1")[0].attrs.class).toBe("name");
  });

  it("links to the older articles", () => {
    const older = all(page, "a").find(({ text }) => text === "Older articles")!;
    const cursor = new URL(older.attrs.href).searchParams.get("after")!;
    expect(openCursor(blog(), cursor)).toBe("two");
  });

  it("links to the newest from a later page", () => {
    const later = indexPage(
      blog(),
      { items, next: null },
      { ...options, after: "abc" },
    );
    expectSound(later);
    expect(later).toContain("Newest articles");
    expect(later).not.toContain("Older articles");
    expect(link(later, "canonical")[0].attrs.href).toBe(
      `${BASE}/the-daily?after=abc`,
    );
  });

  it("of a tag says so", () => {
    const tagged = indexPage(
      blog(),
      { items, next: "two" },
      { ...options, tag: "paper & ink" },
    );
    expectSound(tagged);
    expect(all(tagged, "h1")[0].text.trim()).toBe(
      "Articles tagged paper & ink",
    );
    expect(link(tagged, "canonical")[0].attrs.href).toBe(
      `${BASE}/the-daily?tag=paper+%26+ink`,
    );
    const older = all(tagged, "a").find(
      ({ text }) => text === "Older articles",
    )!;
    expect(new URL(older.attrs.href).searchParams.get("tag")).toBe(
      "paper & ink",
    );
  });

  it("lists the topics", () => {
    const topics = indexPage(
      blog(),
      { items, next: null },
      {
        ...options,
        tags: [{ tag: "paper", count: 3 }],
      },
    );
    expect(all(topics, "a").map(({ attrs }) => attrs.href)).toContain(
      `${BASE}/the-daily?tag=paper`,
    );
  });

  it("links to the site's articles when there is one", () => {
    const own = blog({ siteAddress: "https://blog.example.com/{slug}" });
    const built = indexPage(own, { items, next: null }, options);
    expect(all(built, "a").map(({ attrs }) => attrs.href)).toContain(
      "https://blog.example.com/one",
    );
  });

  it("says so when there is nothing", () => {
    const empty = indexPage(
      blog({ tagline: "" }),
      { items: [], next: null },
      options,
    );
    expectSound(empty);
    expect(empty).toContain("Nothing published yet.");
    const tag = indexPage(
      blog(),
      { items: [], next: null },
      { ...options, tag: "x" },
    );
    expect(tag).toContain("No articles with this tag.");
  });

  it("lets nothing hostile out", () => {
    const hostile = hostileBlog();
    const built = indexPage(
      hostile,
      { items: [hostileArticle(), hostileArticle()], next: HOSTILE },
      {
        ...options,
        tag: HOSTILE,
        after: HOSTILE,
        tags: [{ tag: HOSTILE, count: 1 }],
      },
    );
    expectSound(built);
    expect(all(built, "script")).toEqual([]);
    expect(all(built, "img")).toEqual([]);
    expectSound(
      indexPage(hostile, { items: [hostileArticle()], next: null }, options),
    );
  });
});

describe("the page for nothing", () => {
  it("is sound, and not for search engines", () => {
    for (const page of [
      notFoundPage(blog(), options),
      notFoundPage(null, options),
      notFoundPage(hostileBlog(), options),
    ]) {
      expectSound(page);
      expect(meta(page, "robots")).toBe("noindex");
    }
    expect(notFoundPage(blog(), options)).toContain(`href="${BASE}/the-daily"`);
    expect(notFoundPage(null, options)).toContain("Page not found");
  });
});

it("loads the pictures of a list once they come into view, but for the first", () => {
  const cover = { ...COVER };
  const items = ["a", "b", "c"].map((slug) => article({ slug, cover }));
  for (const more of [{}, { tag: "news" }]) {
    const page = indexPage(
      blog(),
      { items, next: null },
      { ...options, ...more },
    );
    expect(all(page, "img").map(({ attrs }) => attrs.loading)).toEqual([
      ...[undefined, "lazy", "lazy"],
    ]);
  }
  const alone = articlePage(blog(), article({ cover }), options);
  expect(all(alone, "img")[0].attrs.loading).toBeUndefined();
});

describe("an article with a video", () => {
  const film = {
    ...{ url: "https://media.example/m/film.mp4", mimeType: "video/mp4" },
    ...{ alt: 'A "press"', width: 1920, height: 1080 },
  };
  const page = articlePage(blog(), article({ cover: film }), options);

  it("shows it with controls, and loads no more than it has to", () => {
    expectSound(page);
    expect(all(page, "video").map(({ attrs }) => attrs)).toEqual([
      {
        ...{
          src: film.url,
          controls: "",
          playsinline: "",
          preload: "metadata",
        },
        ...{ width: "1920", height: "1080", "aria-label": film.alt },
      },
    ]);
    expect(all(page, "img")).toEqual([]);
    expect(headers("page", page)["content-security-policy"]).toContain(
      "media-src https: 'self'",
    );
  });

  it("is shared as a video, and as no picture", () => {
    expect(meta(page, "og:video")).toBe(film.url);
    expect(meta(page, "og:video:type")).toBe("video/mp4");
    expect(meta(page, "og:image")).toBeUndefined();
    expect(meta(page, "twitter:card")).toBe("summary");
    expect(page).not.toMatch(/"image":/);
  });

  it("has no picture in a list", () => {
    const list = indexPage(
      blog(),
      {
        items: [article({ cover: film }), article({ cover: film })],
        next: null,
      },
      options,
    );
    expectSound(list);
    expect(all(list, "img")).toEqual([]);
    expect(list).not.toContain("film.mp4");
  });
});

describe("the headers", () => {
  const page = articlePage(blog(), article(), options);
  const sent = headers("page", page);

  it("let a long word in a tag or name wrap", () => {
    const style = all(page, "style")[0].text;
    expect(style).toContain(".chips li,.byline>*{min-width:0;max-width:100%}");
    expect(style).toContain(".chips a,.byline{overflow-wrap:anywhere}");
  });

  it("allow the page's own style and no script", () => {
    const style = all(page, "style")[0].text;
    const hash = btoa(
      String.fromCharCode(...sha256(new TextEncoder().encode(style))),
    );
    const policy = sent["content-security-policy"];
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain(`style-src 'sha256-${hash}'`);
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).not.toMatch(/script-src|'unsafe-inline'/);
    expect(sent["x-content-type-options"]).toBe("nosniff");
    expect(sent["cache-control"]).toBe("public, max-age=60");
  });

  it("name the content", () => {
    expect(sent.etag).toMatch(/^"[\w+/-]+"$/);
    expect(headers("page", page).etag).toBe(sent.etag);
    expect(headers("page", `${page} `).etag).not.toBe(sent.etag);
  });

  it.each([
    ["page", "text/html"],
    ["rss", "application/rss+xml"],
    ["jsonFeed", "application/feed+json"],
    ["sitemap", "application/xml"],
  ] as const)("of %s say %s", (kind, type) => {
    expect(headers(kind, "")["content-type"]).toBe(`${type}; charset=utf-8`);
  });
});
