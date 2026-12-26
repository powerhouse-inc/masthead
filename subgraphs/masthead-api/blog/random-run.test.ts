/**
 * Many posts that wait, go out, fail, stick at their site or are taken down, and
 * a stranger who tries everything after each round. Whatever happens:
 *
 * 1. a reader gets each article that is out, word by word as it was sealed, on
 *    every way to the blog;
 * 2. nothing of any other post is on any of them, whatever a stranger guesses;
 * 3. nothing in a text runs, and no page tells an id.
 *
 * `MASTHEAD_ROUNDS` makes the run longer, and `MASTHEAD_SEED` another one.
 */
import { createSchema, type SubgraphArgs } from "@powerhousedao/reactor-api";
import type * as GraphQL from "graphql";
import { createRequire } from "node:module";
import { Post } from "../../../document-models/post/index.js";
import { cleanLine } from "../../../lib/blog/escape.js";
import { sealCursor } from "../../../lib/blog/links.js";
import { setArticlesSource } from "../../../lib/blog/source.js";
import { elements, HOSTILE, xml } from "../../../lib/blog/testing.js";
import { MastheadBlogSubgraph } from "../../masthead-blog/index.js";
import type { Copy } from "../publishing/copies.js";
import { day } from "../publishing/testing.js";
import { PEOPLE } from "../testing.js";
import { nameForReaders } from "./files.js";
import { fileAt } from "./media.js";
import { pageRoutes } from "./pages.js";
import { BLOGS, createBlogWorld, MEDIA, SWITCHBOARD } from "./testing.js";

const { graphql } = createRequire(import.meta.url)("graphql") as typeof GraphQL;

const ROUNDS = Number(process.env.MASTHEAD_ROUNDS ?? 3);
const SEED = Number(process.env.MASTHEAD_SEED ?? 1);
const STEPS = 40;

/** Always the same numbers for the same seed. */
function randomFrom(seed: number) {
  let state = seed;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) | 0;
    return ((state >>> 8) & 0xffffff) / 2 ** 24;
  };
  const upTo = (most: number) => Math.floor(next() * most);
  return {
    upTo,
    pick: <T>(list: readonly T[]): T => list[upTo(list.length)],
    chance: (percent: number) => next() * 100 < percent,
  };
}

/** Parts of texts that try to get out of where they stand. */
const PIECES = [
  ...[
    "Some *news*.",
    "# Heading",
    "| a | b |\n|--|:-:|\n| 1 | 2 |",
    "- one\n- two",
  ],
  ...["```\n</pre><script>alert(1)</script>\n```", "[x](javascript:alert(1))"],
  ...["<img src=x onerror=alert(1)>", "[y](https://ok.example/?a=1&b='\")"],
  ...[
    "![pic](https://a.example/p.png)",
    '![p"><b](https://a.example/q.png "t")',
  ],
  ...[HOSTILE.replaceAll("\n", " "), "&lt;script&gt; ]]> --> \u202E abc"],
  ...["masthead-media.invalid/x", "Grüße 👩‍👩‍👧 مرحبا"],
];

interface Told {
  id: string;
  marker: string;
  title: string;
  slug: string;
}

const own = new Set(["SENT", "SENDING", "UNCLEAR"]);

async function play(seed: number) {
  const random = randomFrom(seed);
  const world = await createBlogWorld();
  setArticlesSource(world.articles);
  const routes = pageRoutes({ articles: world.articles, base: () => BLOGS });
  const subgraph = new MastheadBlogSubgraph({
    http: { baseUrl: SWITCHBOARD },
  } as unknown as SubgraphArgs);
  const schema = createSchema([], subgraph.resolvers, subgraph.typeDefs);
  let sticks = false;
  world.own.address = random.chance(40) ? "https://site.example/{slug}" : null;
  world.own.site = {
    ...world.own.site,
    hasCalled: () => Promise.resolve(true),
    troubleAt: () => Promise.resolve(sticks ? "It doesn't answer." : undefined),
  };
  const posts: Told[] = [];
  let minute = 0;
  const now = () => new Date(Date.parse(day("08:00")) + minute * 60_000);

  async function write() {
    const marker = `zq${posts.length}x${random.upTo(1e9).toString(36)}q`;
    const title = `${marker} ${random.pick(PIECES).replaceAll("\n", " ")}`;
    const body = Array.from({ length: 1 + random.upTo(4) }, () =>
      random.pick(PIECES),
    ).join("\n\n");
    const slug = `${marker}-post`;
    const who = { by: { id: PEOPLE.author }, at: now().toISOString() };
    const steps = [
      Post.actions.editContent({
        tags: [`tag ${marker}`, random.pick(["news", "a/b?c", "<b>"])],
        excerpt: random.chance(50) ? `${marker} "short" </p>` : "",
        ...who,
      }),
    ];
    const inMinutes = 1 + random.upTo(10);
    const slotAt = new Date(now().getTime() + inMinutes * 60_000);
    const id = await world.post({
      ...{ to: [["blog", "MAIN"]], title, body: `${marker} ${body}`, slug },
      ...{ steps, slotAt: slotAt.toISOString() },
      isApproved: random.chance(85),
    });
    posts.push({ id, marker, title, slug });
  }

  const look = async () => {
    vi.setSystemTime(now());
    for (const { id } of posts) {
      const { status } = world.stateOf(id);
      if (status !== "PUBLISHED") await world.publisher.look(id);
    }
    await world.publisher.idle();
  };
  const stateIn = (id: string) => {
    const { deliveries, offBlogAt } = world.stateOf(id);
    const status = deliveries.find(
      ({ channelId }) => channelId === "blog",
    )?.status;
    return { status, offBlogAt };
  };
  let isOn = true;
  /** As the documents have it, which the blog never asks. */
  const isOut = ({ id }: Told) => {
    const { status, offBlogAt } = stateIn(id);
    return isOn && own.has(status ?? "") && offBlogAt === null;
  };

  async function step() {
    minute += random.upTo(5);
    vi.setSystemTime(now());
    const one = posts.length > 0 ? random.pick(posts) : undefined;
    const what = random.upTo(10);
    if (what < 4 || !one) return write();
    if (what < 7) return look();
    const { status, offBlogAt } = stateIn(one.id);
    if (what === 7 && own.has(status ?? "") && offBlogAt === null) {
      await world.api.run(
        "mastheadTakeOffBlog",
        { postId: one.id },
        PEOPLE.editor,
      );
    } else if (what === 8) {
      const isStuck = status === "UNCLEAR" || status === "SENDING";
      if (isStuck && random.chance(50)) {
        const { at } = world.deliveryOf(one.id, "blog");
        const args = { postId: one.id, channelId: "blog", seenAt: at };
        await world.api.run("mastheadSkipDelivery", args, PEOPLE.editor);
      } else sticks = !sticks;
    } else if (random.chance(30)) {
      isOn = !isOn;
      await world.enable("blog", isOn);
    }
  }

  // ── what a stranger does ────────────────────────────────────────────────

  async function get(path: string): Promise<{ status: number; text: string }> {
    const url = new URL(path, `${BLOGS}/`);
    const asked = url.pathname.split("/blog/")[1].split("/");
    const route = routes.find((one) => {
      const names = one.path.split("/").slice(1);
      return (
        names.length === asked.length &&
        names.every((name, i) => name.startsWith(":") || name === asked[i])
      );
    })!;
    const [blog, article] = asked.map(decodeURIComponent);
    const answer = await route.handler(new Request(url), {
      params: { blog, article },
    });
    return { status: answer.status, text: await answer.text() };
  }
  async function ask<T>(source: string, variableValues: object): Promise<T> {
    const { data, errors } = await graphql({
      ...{ schema, source, contextValue: { headers: {} } },
      variableValues: variableValues as Record<string, unknown>,
    });
    if (errors) throw errors[0];
    return Object.values(data as Record<string, T>)[0];
  }
  /** Addresses of files are others than in the ledger, and are looked at apart. */
  const plain = (text: string) =>
    text.replace(
      /https:\/\/(?:masthead-media\.invalid|switchboard\.example\/api\/@froid1911\/masthead\/media)\/[\w-]+\.png/g,
      "FILE",
    );
  const textOf = (html: string) =>
    elements(`<div>${html}</div>`)
      .find(({ tag }) => tag === "body")!
      .text.replace(/\s+/g, " ")
      .trim();
  const FIELDS =
    "slug title excerpt html markdown text tags cover { url } author publishedAt updatedAt canonicalUrl";
  interface Shown {
    slug: string;
    title: string;
    html: string;
    markdown: string;
    text: string;
    tags: string[];
    author: string;
    publishedAt: string;
  }

  async function check() {
    const blog = isOn ? await world.blog() : null;
    const out = posts.filter(isOut);
    const hidden = posts.filter((one) => !isOut(one));
    const everything: string[] = [];

    // The subgraph, page by page.
    const listed: Shown[] = [];
    let after: string | null = null;
    do {
      const page: { items: Shown[]; next: string | null } | null = await ask(
        `query ($after: String) { mastheadArticles(blog: "the-daily", first: 7, after: $after) { items { ${FIELDS} } next } }`,
        { after },
      );
      if (!page) break;
      listed.push(...page.items);
      after = page.next;
      if (after) expect(page.items).toHaveLength(7);
    } while (after);
    expect(listed.map(({ slug }) => slug).toSorted()).toEqual(
      out.map(({ slug }) => slug).toSorted(),
    );
    const times = listed.map(({ publishedAt }) => publishedAt);
    expect(times).toEqual(times.toSorted().toReversed());
    everything.push(JSON.stringify(listed));

    for (const { id, slug, title } of out) {
      const row = await world.row(id, "blog");
      const sealed = (await world.ledger.copiesOf(id, row.round)).find(
        ({ number }) => number === row.copy_number,
      )!;
      const copy = JSON.parse(sealed.copy) as Copy;
      expect(copy.title).toBe(cleanLine(title));
      const article = listed.find((one) => one.slug === slug)!;
      expect({
        ...{ title: article.title, text: article.text, tags: article.tags },
        ...{ html: plain(article.html), markdown: plain(article.markdown) },
        author: article.author,
      }).toEqual({
        ...{ title: copy.title, text: copy.text, tags: copy.tags },
        ...{ html: plain(copy.html), markdown: plain(copy.markdown) },
        author: "Bo",
      });
      const page = await get(`the-daily/${slug}`);
      expect(page.status).toBe(200);
      everything.push(page.text);
      const found = elements(page.text);
      expect(found.find(({ tag }) => tag === "h1")!.text).toBe(copy.title);
      const prose = found.find(({ attrs }) => attrs.class === "prose")!;
      expect(prose.text.replace(/\s+/g, " ").trim()).toBe(textOf(copy.html));
      // Every image is Masthead's own, and is there.
      const images = found.filter(({ tag }) => tag === "img");
      expect(images).toHaveLength(copy.html.split("<img ").length - 1);
      for (const { attrs } of images) {
        expect(attrs.src.startsWith(`${MEDIA}/`)).toBe(true);
        const name = attrs.src.slice(MEDIA.length + 1);
        expect(await fileAt(world, name)).toBeDefined();
      }
    }

    // The pages and feeds, with every tag and cursor there is.
    const tags = await ask<{ tag: string; count: number }[] | null>(
      `{ mastheadTags(blog: "the-daily") { tag count } }`,
      {},
    );
    everything.push(JSON.stringify(tags));
    for (const path of ["", "/feed.xml", "/feed.json", "/sitemap.xml"]) {
      const { status, text } = await get(`the-daily${path}`);
      expect(status).toBe(blog ? 200 : 404);
      everything.push(text);
      if (!blog) continue;
      if (path === "/feed.xml") {
        const items = xml(text).filter(({ tag }) => tag === "guid");
        expect(items).toHaveLength(Math.min(out.length, 50));
      }
      if (path === "/feed.json") {
        const { items } = JSON.parse(text) as { items: { title: string }[] };
        expect(items.map(({ title }) => title)).toEqual(
          listed.slice(0, 50).map(({ title }) => title),
        );
      }
      if (path === "/sitemap.xml") {
        const all = xml(text).filter(({ tag }) => tag === "url");
        expect(all).toHaveLength(out.length + 1);
      }
    }

    // What a stranger guesses of the others.
    for (const { id, slug, marker } of hidden) {
      expect((await get(`the-daily/${slug}`)).status).toBe(404);
      const query = `query ($s: String!) { mastheadArticle(blog: "the-daily", slug: $s) { title } }`;
      expect(await ask(query, { s: slug })).toBeNull();
      const tag = encodeURIComponent(`tag ${marker}`);
      expect((await get(`the-daily?tag=${tag}`)).status).toBe(404);
      const soon = new Date(now().getTime() + 60_000).toISOString();
      const cursor = blog && sealCursor(blog, `${soon} ${slug}`);
      const older = await get(`the-daily?after=${cursor}`);
      expect(older.status).toBe(out.length > 0 ? 200 : 404);
      everything.push(older.text);
      for (const file of await world.ledger.filesOf(id)) {
        expect(await fileAt(world, file.name)).toBeUndefined();
      }
      const db = await world.shelf.ofPost(id);
      const copy = db && (await world.shelf.copyOf(db));
      for (const { name } of copy?.images ?? []) {
        expect(await fileAt(world, nameForReaders(name!))).toBeUndefined();
      }
    }
    const all = everything.join("\n");
    for (const { marker } of hidden) expect(all).not.toContain(marker);
    for (const secret of [
      ...[...Object.values(PEOPLE), world.driveId, world.publicationId],
      ...posts.map(({ id }) => id),
    ]) {
      expect(all).not.toContain(secret);
    }
    // Nothing runs: no handler, no script but the data for search engines.
    for (const text of everything) {
      if (!text.startsWith("<!DOCTYPE")) continue;
      for (const { tag, attrs } of elements(text)) {
        expect(Object.keys(attrs).filter((key) => /^on/i.test(key))).toEqual(
          [],
        );
        if (tag === "script") expect(attrs.type).toBe("application/ld+json");
        expect(["iframe", "object", "embed", "form", "base"]).not.toContain(
          tag,
        );
        for (const key of ["href", "src"]) {
          if (tag === "link" && attrs.rel === "icon") continue;
          expect(attrs[key] ?? "").not.toMatch(/^\s*(?:javascript|data):/i);
        }
      }
    }
    return out.length;
  }

  const counts: number[] = [];
  for (let turn = 0; turn < STEPS; turn++) {
    await step();
    if (turn % 5 === 4) counts.push(await check());
  }
  return { posts: posts.length, most: Math.max(...counts) };
}

it("a reader gets what was sealed, and nothing of the rest", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  let most = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const seed = SEED + round;
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(day("08:00")) });
    try {
      most = Math.max(most, (await play(seed)).most);
    } catch (error) {
      throw new Error(`With MASTHEAD_SEED=${seed} MASTHEAD_ROUNDS=1`, {
        cause: error,
      });
    } finally {
      vi.useRealTimers();
      setArticlesSource(null);
    }
  }
  // Otherwise it has shown nothing.
  expect(most).toBeGreaterThan(3);
}, 600_000);
