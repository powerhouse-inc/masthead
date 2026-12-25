import { createSchema, type SubgraphArgs } from "@powerhousedao/reactor-api";
import type * as GraphQL from "graphql";
import { createRequire } from "node:module";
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
