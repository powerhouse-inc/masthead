import { createSchema, type SubgraphArgs } from "@powerhousedao/reactor-api";
import type * as GraphQL from "graphql";
import { createRequire } from "node:module";
import { publicGate } from "../../lib/blog/gate.js";
import { sealCursor } from "../../lib/blog/links.js";
import { setArticlesSource } from "../../lib/blog/source.js";
import {
  article,
  blog,
  COVER,
  HOSTILE,
  memoryArticles,
} from "../../lib/blog/testing.js";
import { MastheadBlogSubgraph } from "./index.js";

/** The copy that built the schema. Vitest gives `import` another one. */
const { graphql, printType } = createRequire(import.meta.url)(
  "graphql",
) as typeof GraphQL;

const URL_OF_PACKAGE = "https://s.example/api/@froid1911/masthead";
const subgraph = new MastheadBlogSubgraph({
  http: { baseUrl: URL_OF_PACKAGE },
} as unknown as SubgraphArgs);
const schema = createSchema([], subgraph.resolvers, subgraph.typeDefs);

/** A call with nobody signed in and no way to read documents. */
async function ask<T>(source: string, variableValues = {}) {
  const { data, errors } = await graphql({
    schema,
    source,
    variableValues,
    contextValue: { headers: {} },
  });
  if (errors) throw errors[0];
  return JSON.parse(JSON.stringify(data)) as T;
}

const ARTICLE =
  "slug title excerpt html markdown text tags cover { url alt width height mimeType } author publishedAt updatedAt canonicalUrl";

const many = Array.from({ length: 60 }, (_, i) =>
  article({ slug: `a${i}`, tags: i < 3 ? ["paper"] : ["news"] }),
);

interface Page {
  mastheadArticles: {
    items: { slug: string }[];
    next: string | null;
  } | null;
}

const list = async (args: Record<string, unknown> = {}) =>
  (
    await ask<Page>(
      `query($blog: String!, $first: Int, $after: String, $tag: String) {
        mastheadArticles(blog: $blog, first: $first, after: $after, tag: $tag) {
          items { slug } next
        }
      }`,
      { blog: "the-daily", ...args },
    )
  ).mastheadArticles!;

describe("the blog's API", () => {
  let calls: unknown[];
  beforeEach(() => {
    const memory = memoryArticles(blog(), many);
    calls = memory.calls;
    setArticlesSource(memory.source);
  });
  afterEach(() => setArticlesSource(null));

  const everything = `{
    mastheadBlog(slug: "the-daily") { slug }
    mastheadArticles(blog: "the-daily") { next }
    mastheadArticle(blog: "the-daily", slug: "a0") { slug }
    mastheadTags(blog: "the-daily") { tag }
  }`;
  const nothing = {
    mastheadBlog: null,
    mastheadArticles: null,
    mastheadArticle: null,
    mastheadTags: null,
  };

  it("has no blog until a source is set", async () => {
    setArticlesSource(null);
    await expect(ask(everything)).resolves.toEqual(nothing);
  });

  it("answers for no other blog", async () => {
    await expect(
      ask(everything.replaceAll('"the-daily"', '"other"')),
    ).resolves.toEqual(nothing);
  });

  it("gives the publication", async () => {
    await expect(
      ask(`{ mastheadBlog(slug: "the-daily") {
        slug name tagline language timezone siteAddress } }`),
    ).resolves.toEqual({ mastheadBlog: blog() });
  });

  it("gives an article, with its own page as canonical", async () => {
    const one = article({ cover: COVER });
    setArticlesSource(memoryArticles(blog(), [one]).source);
    await expect(
      ask(
        `{ mastheadArticle(blog: "the-daily", slug: "hello") { ${ARTICLE} } }`,
      ),
    ).resolves.toEqual({
      mastheadArticle: {
        ...one,
        publishedAt: "2027-01-12T23:30:00.000Z",
        updatedAt: "2027-01-12T23:30:00.000Z",
        canonicalUrl: `${URL_OF_PACKAGE}/blog/the-daily/hello`,
      },
    });
  });

  it.each([
    [
      { canonicalUrl: "https://else.example/x" },
      null,
      "https://else.example/x",
    ],
    [{}, "https://own.example/{slug}", "https://own.example/hello"],
    [
      { canonicalUrl: "javascript:x" },
      "https://o.example/{slug}",
      "https://o.example/hello",
    ],
  ])(
    "names %j with site %s canonical as %s",
    async (over, siteAddress, url) => {
      setArticlesSource(
        memoryArticles(blog({ siteAddress }), [article(over)]).source,
      );
      await expect(
        ask(
          `{ mastheadArticle(blog: "the-daily", slug: "hello") { canonicalUrl } }`,
        ),
      ).resolves.toEqual({ mastheadArticle: { canonicalUrl: url } });
    },
  );

  it("leaves out a cover without a web address", async () => {
    const one = article({ cover: { ...COVER, url: "javascript:x" } });
    setArticlesSource(memoryArticles(blog(), [one]).source);
    await expect(
      ask(
        `{ mastheadArticle(blog: "the-daily", slug: "hello") { cover { url } } }`,
      ),
    ).resolves.toEqual({ mastheadArticle: { cover: null } });
  });

  const aliases = (count: number, field: (i: number) => string) =>
    Array.from({ length: count }, (_, i) => field(i)).join(" ");

  /** The answer with its errors: a refused field leaves the others. */
  async function raw(source: string) {
    const { data, errors = [] } = await graphql({
      schema,
      source,
      contextValue: { headers: {} },
    });
    return {
      given: Object.values(data ?? {}).filter(Boolean),
      codes: errors.map(({ extensions }) => extensions.code),
      size: JSON.stringify(data).length,
    };
  }

  describe("what one request can ask for", () => {
    const lists = (count: number, first: number) =>
      aliases(
        count,
        (i) =>
          `a${i}: mastheadArticles(blog: "the-daily", first: ${first}) { items { slug } }`,
      );

    it("is 50 articles over all its fields", async () => {
      const answer = await raw(`{ ${lists(100, 50)} }`);
      expect(answer.given).toHaveLength(1);
      expect(answer.codes).toHaveLength(99);
      expect(new Set(answer.codes)).toEqual(new Set(["BAD_USER_INPUT"]));
      expect(calls).toHaveLength(1);
    });

    it("counts single articles too", async () => {
      const answer = await raw(
        `{ ${lists(1, 49)}
           b: mastheadArticle(blog: "the-daily", slug: "a0") { slug }
           c: mastheadArticle(blog: "the-daily", slug: "a1") { slug } }`,
      );
      expect(answer.given).toHaveLength(2);
      expect(answer.codes).toEqual(["BAD_USER_INPUT"]);
    });

    it("is 10 fields, also through fragments", async () => {
      const fields = aliases(
        6,
        (i) => `x${i}: mastheadBlog(slug: "the-daily") { slug }`,
      );
      const more = fields.replaceAll("x", "y");
      const answer = await raw(
        `{ ...One ...Two ...One } fragment One on Query { ${fields} }
         fragment Two on Query { ${more} }`,
      );
      expect(answer.given).toHaveLength(10);
      expect(answer.codes).toHaveLength(2);
    });

    it("starts again with the next request", async () => {
      for (let i = 0; i < 3; i++) {
        expect((await list({ first: 50 })).items).toHaveLength(50);
      }
    });

    const one = (selection: string, rest = "") =>
      `{ mastheadArticle(blog: "the-daily", slug: "a0") { ${selection} } } ${rest}`;

    it("is the same field of an article twice", async () => {
      expect((await raw(one("a: html b: html"))).codes).toEqual([]);
      // The same name twice is one field.
      expect((await raw(one("html html html"))).codes).toEqual([]);
    });

    it.each([
      one("a: html b: html c: html"),
      one(
        "html ...F",
        "fragment F on MastheadArticle { b: html ...G } fragment G on MastheadArticle { c: html }",
      ),
      one("a: __typename b: __typename c: __typename"),
      one("a: tags b: tags ... on MastheadArticle { tags }"),
      one("x: cover { url } y: cover { url } z: cover { url }"),
      `{ mastheadArticles(blog: "the-daily") {
           a: items { title } b: items { title } c: items { title } } }`,
      `{ mastheadArticles(blog: "the-daily") {
           items { a: title b: title c: title } } }`,
      `{ mastheadBlog(slug: "the-daily") { a: name b: name c: name } }`,
    ])("refuses %s", async (source) => {
      setArticlesSource(
        memoryArticles(blog(), [article({ slug: "a0", cover: COVER })]).source,
      );
      const answer = await raw(source);
      expect(answer.codes).toEqual(["BAD_USER_INPUT"]);
      expect(answer.given).toEqual([]);
    });

    it("is 5 MB of article text, counted before it is sent", async () => {
      // Each is a megabyte of Markdown, and as much again as HTML and text.
      const long = Array.from({ length: 4 }, (_, i) =>
        article({ slug: `a${i}`, markdown: "x".repeat(1_000_000) }),
      );
      setArticlesSource(memoryArticles(blog(), long).source);
      const list = (selection: string) =>
        raw(
          `{ mastheadArticles(blog: "the-daily") { items { ${selection} } } }`,
        );

      expect((await list("slug html")).codes).toEqual([]);
      expect((await list("html markdown text")).codes).toEqual([
        "BAD_USER_INPUT",
      ]);
      expect((await list("a: markdown b: markdown")).codes).toEqual([
        "BAD_USER_INPUT",
      ]);
      const several = await raw(
        `{ ${aliases(10, (i) => `a${i}: mastheadArticle(blog: "the-daily", slug: "a0") { markdown }`)} }`,
      );
      expect(several.given).toHaveLength(4);
      expect(several.size).toBeLessThan(5_100_000);
    });

    it.each([
      `{ mastheadArticles(blog: "the-daily", after: "${"a".repeat(1001)}") { next } }`,
      `{ mastheadArticles(blog: "the-daily", tag: "${"a".repeat(201)}") { next } }`,
      `{ mastheadArticles(blog: "${"a".repeat(81)}") { next } }`,
      `{ mastheadArticle(blog: "the-daily", slug: "${"a".repeat(81)}") { slug } }`,
      `{ mastheadBlog(slug: "${"a".repeat(81)}") { slug } }`,
      `{ mastheadTags(blog: "${"a".repeat(81)}") { tag } }`,
    ])("refuses a long argument before any work: %#", async (source) => {
      const asked = vi.fn();
      setArticlesSource({
        ...memoryArticles(blog(), many).source,
        blog: asked,
      });
      expect((await raw(source)).codes).toEqual(["BAD_USER_INPUT"]);
      expect(asked).not.toHaveBeenCalled();
    });
  });

  it("gives 20 articles, or as many as asked, up to 50", async () => {
    expect((await list()).items).toHaveLength(20);
    expect((await list({ first: 3 })).items).toHaveLength(3);
    expect((await list({ first: 1000 })).items).toHaveLength(50);
    expect((await list({ first: -4 })).items).toHaveLength(1);
  });

  it("pages with a cursor, to the end", async () => {
    const first = await list({ first: 50 });
    expect(first.next).not.toBeNull();
    expect(first.next).not.toBe("a49");
    const rest = await list({ first: 50, after: first.next });
    expect(rest.items.map(({ slug }) => slug)).toEqual(
      many.slice(50).map(({ slug }) => slug),
    );
    expect(rest.next).toBeNull();
  });

  it.each(["49", "a49", "", sealCursor(blog({ slug: "other" }), "a49")])(
    "refuses the cursor %j",
    async (after) => {
      await expect(list({ after })).rejects.toMatchObject({
        extensions: { code: "BAD_USER_INPUT" },
      });
      expect(calls).toEqual([]);
    },
  );

  it("filters by tag, and counts the tags", async () => {
    expect((await list({ tag: "paper" })).items).toHaveLength(3);
    await expect(
      ask(`{ mastheadTags(blog: "the-daily") { tag count } }`),
    ).resolves.toEqual({
      mastheadTags: [
        { tag: "paper", count: 3 },
        { tag: "news", count: 57 },
      ],
    });
  });

  it("passes hostile text on as it is, in JSON", async () => {
    const one = article({ slug: "h", title: HOSTILE.toWellFormed() });
    setArticlesSource(memoryArticles(blog(), [one]).source);
    await expect(
      ask(`{ mastheadArticle(blog: "the-daily", slug: "h") { title } }`),
    ).resolves.toEqual({ mastheadArticle: { title: one.title } });
  });

  it("says nothing about a failure", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    setArticlesSource({
      ...memoryArticles(blog(), many).source,
      blog: () => Promise.reject(new Error("table secret_posts is gone")),
    });
    await expect(list()).rejects.toThrow(
      "Something went wrong. Try again in a moment.",
    );
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it("only reads, and names no document or person by id", () => {
    expect(schema.getMutationType()).toBeFalsy();
    expect(schema.getSubscriptionType()).toBeFalsy();
    // The types of the answers, without what GraphQL and federation add.
    const printed = Object.values(schema.getTypeMap())
      .filter(({ name }) => name === "Query" || name.startsWith("Masthead"))
      .map((type) => printType(type))
      .join("\n");
    expect(printed).toContain("type MastheadArticle {");
    expect(printed).not.toMatch(/\b(OID|PHID|ID)\b|\b\w*(id|Id)\s*[:(]/);
    const queries = Object.keys(schema.getQueryType()!.getFields());
    // Federation adds its own, with an underscore.
    expect(queries.filter((name) => !name.startsWith("_"))).toEqual([
      "mastheadBlog",
      "mastheadArticles",
      "mastheadArticle",
      "mastheadTags",
    ]);
  });
});

it("asks to come back when too many readers are there", async () => {
  const { source } = memoryArticles(blog(), many);
  setArticlesSource(source);
  let end = () => {};
  const over = new Promise<void>((go) => (end = go));
  const busy = Array.from({ length: 4 }, () => publicGate().run(() => over));
  const looked = vi.spyOn(source, "blog");
  const fields = [
    'mastheadBlog(slug: "the-daily") { name }',
    'mastheadArticles(blog: "the-daily") { next }',
    'mastheadArticle(blog: "the-daily", slug: "a1") { title }',
    'mastheadTags(blog: "the-daily") { tag }',
  ];
  const answers = await Promise.allSettled(
    fields.map((one) => ask(`{ ${one} }`)),
  );
  for (const answer of answers) {
    expect(answer).toMatchObject({
      status: "rejected",
      reason: {
        message: expect.stringMatching(/Try again in a few seconds/) as string,
        extensions: {
          code: "TOO_BUSY",
          http: { status: 503, headers: new Map([["retry-after", "5"]]) },
        },
      },
    });
  }
  expect(looked).not.toHaveBeenCalled();
  end();
  await Promise.all(busy);
  expect(await ask(`{ mastheadBlog(slug: "the-daily") { name } }`)).toEqual({
    mastheadBlog: { name: "The Daily" },
  });
});
