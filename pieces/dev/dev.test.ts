import { createHash } from "node:crypto";
import type { PublishInput } from "../../integrations/types.js";
import { renderMarkdown } from "../../lib/markdown.js";
import {
  errorOf,
  type Received,
  type Reply,
  runPublish,
  startPlatform,
  testsOfConnection,
  testsOfPublishing,
  WHOLE_INPUT,
} from "../shared/testing.js";
import { dev } from "./index.js";
import { DEV_API } from "./lib/api.js";
import { devPublishAction } from "./lib/actions/publish.js";
import { devAuth } from "./lib/auth.js";

const KEY = "dev-4711-geheim";
const LIVE = "https://dev.to/anna/a-title-4k2j";
const ARTICLE = { id: 11, url: LIVE, published_at: "2026-12-25T12:00:00Z" };
const COVER = "https://masthead.example/m/1";
const MARK = `<!-- masthead:${createHash("sha256").update("delivery-1").digest("hex").slice(0, 16)} -->`;

// The tests don't wait out DEV's one write a second.
DEV_API.pauseMs = 0;

const publish = (address: string, input: PublishInput) => {
  DEV_API.address = address;
  return runPublish(devPublishAction, { apiKey: ` ${KEY}\n` }, input);
};

interface Article {
  title?: string;
  body_markdown?: string;
  published?: boolean;
  [field: string]: unknown;
}

const articleOf = ({ body }: Received) =>
  (JSON.parse(body.toString()) as { article: Article }).article;

const isWrite = ({ method }: Received) => method === "POST" || method === "PUT";

/** The request that publishes: an update that only says `published`. */
const isPost = (request: Received) =>
  request.method === "PUT" &&
  request.path === "/api/articles/11" &&
  articleOf(request).published === true;

/** A draft with this text, as DEV shows it. */
const draftOf = (html: string) => ({
  id: 11,
  url: `${LIVE}-temp-slug-1`,
  body_html: html,
});

const SHOWN = renderMarkdown(WHOLE_INPUT.markdown).html;

/** DEV, which shows a draft as `html` says. */
const devWith =
  (html: string = SHOWN) =>
  (request: Received): Reply => {
    if (isPost(request)) return { json: ARTICLE };
    if (request.method === "POST" && request.path === "/api/articles") {
      return { status: 201, json: draftOf(html) };
    }
    if (request.method === "PUT") return { json: draftOf(html) };
    if (request.path.startsWith("/api/articles/me/")) return { json: [] };
    if (request.path === "/api/users/me") {
      return { json: { id: 1, username: "anna" } };
    }
    return { status: 404 };
  };

const reply = devWith();
const refusal = (error: string) => ({ error, status: 422 });

interface Scenario {
  input?: Partial<PublishInput>;
  platform?: (request: Received) => Reply;
  answer?: (request: Received) => Reply | undefined;
}

/** Publishes once and tells what was asked of DEV. */
async function send({
  input = {},
  platform = reply,
  answer = () => undefined,
}: Scenario = {}) {
  await using server = await startPlatform(
    (request) => answer(request) ?? platform(request),
  );
  const media = [{ ...WHOLE_INPUT.media[0], url: COVER }];
  const done = publish(server.address, { ...WHOLE_INPUT, media, ...input });
  const [result] = await Promise.allSettled([done]);
  const { requests } = server;
  const written = requests.filter(isWrite);
  return {
    result: result.status === "fulfilled" ? result.value : undefined,
    error: result.status === "rejected" ? (result.reason as Error) : undefined,
    requests,
    paths: requests.map(({ method, path }) => `${method} ${path}`),
    article: written[0] && articleOf(written[0]),
    posts: requests.filter(isPost).length,
  };
}

/** A post whose Markdown DEV shows as `html`. */
const shown = (markdown: string, html: string) =>
  send({ input: { markdown }, platform: devWith(html) });

const LOOKUP = [
  "GET /api/articles/me/published?per_page=50",
  "GET /api/articles/me/unpublished?per_page=50",
];

describe("the DEV piece", () => {
  testsOfPublishing({
    publish,
    isPost,
    reply,
    published: { id: "11", url: LIVE },
    refusal,
    secrets: [KEY],
    loadsMedia: false,
    mediaAddress: COVER,
    sendsAlt: "DEV has no field for the alt text of a cover",
    sendsCanonical: true,
  });

  testsOfConnection({
    auth: devAuth,
    fields: (address) => {
      DEV_API.address = address;
      return { apiKey: KEY };
    },
    isPost,
    reply,
    refusal,
    secrets: [KEY],
    account: () => "@anna on DEV",
  });

  it("saves a draft as approved, checks it, then publishes that draft", async () => {
    const { paths, article, requests } = await send();
    expect(paths).toEqual([
      ...LOOKUP,
      "POST /api/articles",
      "PUT /api/articles/11",
    ]);
    expect(requests[2].headers).toMatchObject({
      "api-key": KEY,
      accept: "application/vnd.forem.api-v1+json",
    });
    expect(article).toEqual({
      title: WHOLE_INPUT.title,
      body_markdown: `${MARK}\n\n${WHOLE_INPUT.markdown}`,
      published: false,
      tags: ["harbour", "sunrise"],
      description: WHOLE_INPUT.excerpt,
      canonical_url: WHOLE_INPUT.canonicalUrl,
      main_image: COVER,
    });
    expect(articleOf(requests[3])).toEqual({ published: true });
  });

  it("sends the first four tags, in the form DEV takes", async () => {
    const tags = ["Web Dev", "c++", "web-dev", "#", "Über", "node.js", "five"];
    const { article } = await send({ input: { tags } });
    expect(article.tags).toEqual(["webdev", "cpp", "über", "nodejs"]);
  });

  it("names C# and C++ apart from C", async () => {
    const { article } = await send({
      input: { tags: ["C#", "C++", "C", "F#"] },
    });
    expect(article.tags).toEqual(["csharp", "cpp", "c", "fsharp"]);
  });

  it("clears what the post doesn't have, also in an older draft", async () => {
    const input = {
      media: [],
      tags: [],
      excerpt: "",
      canonicalUrl: undefined,
    };
    const { article } = await send({ input });
    expect(article).toMatchObject({
      tags: [],
      description: "",
      canonical_url: null,
      main_image: null,
    });
  });

  it("keeps templates and HTML in the text from being run", async () => {
    const markdown = "Write {{ name }} and Vec<String>, or `{{ x }} <b>`.";
    const { article } = await shown(markdown, renderMarkdown(markdown).html);
    expect(article.body_markdown).toBe(
      `${MARK}\n\nWrite {% raw %}{{{% endraw %} name }} and Vec&lt;String>, or \`{{ x }} <b>\`.`,
    );
  });

  it("puts the mark first, so that DEV reads no settings from the text", async () => {
    const markdown = "---\npublished: true\n---\nText";
    const { article } = await shown(markdown, renderMarkdown(markdown).html);
    expect(article.body_markdown).toBe(`${MARK}\n\n${markdown}`);
  });

  it.each([
    [
      "what DEV adds to headings and code",
      "## A head\n\n```js\nx < 1\n```",
      '<h2>\n<a name="a-head" href="#a-head" class="anchor">\n</a>\nA head\n</h2>\n<div class="highlight js-code-highlight">\n<pre class="highlight js"><code><span class="nx">x</span> <span class="o">&lt;</span> <span class="mi">1</span>\n</code></pre>\n<div class="highlight__panel js-actions-panel">\n<div class="highlight__panel-action js-fullscreen-code-action">\n<svg width="20px"><title>Enter fullscreen mode</title><path d="M16"></path></svg>\n<svg><title>Exit fullscreen mode</title></svg>\n</div>\n</div>\n</div>',
    ],
    [
      "other ways to write the same signs",
      'It\'s "5 > 3" & true\u00a0now',
      "<p>It&#39;s &quot;5 &gt; 3&quot; &amp; true&nbsp;now</p>",
    ],
  ])("publishes a draft that differs only by %s", async (_, markdown, html) => {
    const { error, posts } = await shown(markdown, html);
    expect(error).toBeUndefined();
    expect(posts).toBe(1);
  });

  it.each<[string, string, string, RegExp]>([
    [
      "part of a table is gone",
      "| a | b |\n|---|---|\n| secretly | words |",
      "<table><tr><th>a</th><th>b</th></tr><tr><td>secretly</td></tr></table>",
      /part of a table/,
    ],
    [
      "part of the code is gone",
      "```\nsecretly <words>\n```",
      "<pre><code>secretly </code></pre>",
      /part of a code block/,
    ],
    [
      "part of a list is gone",
      "- secretly words\n- more",
      "<ul><li>secretly</li><li>more</li></ul>",
      /part of a list/,
    ],
    [
      "part of a paragraph is gone",
      "secretly {{ words }} here",
      "<p>secretly  here</p>",
      /part of a paragraph/,
    ],
    [
      "DEV shows an error",
      "secretly words",
      "<p>Liquid syntax error: Unknown tag &#39;endraw&#39;</p>",
      /an error in place of the text/,
    ],
    [
      "DEV shows signs that weren't there",
      "secretly words",
      "<p>{% raw %}secretly words{% endraw %}</p>",
      /something that the post doesn't have/,
    ],
    ["the draft is empty", "secretly words", "", /part of a paragraph/],
  ])("doesn't publish when %s", async (_, markdown, html, message) => {
    const { error, posts } = await shown(markdown, html);
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(message);
    expect(error?.message).toMatch(/draft .* dashboard/);
    expect(error?.message).not.toContain("secretly");
    expect(posts).toBe(0);
  });

  it("takes an error that the post itself writes about", async () => {
    const markdown = "Fix a Liquid syntax error";
    const { posts } = await shown(markdown, `<p>${markdown}</p>`);
    expect(posts).toBe(1);
  });

  it("doesn't publish what it can't check", async () => {
    const answer = (request: Received) =>
      request.method === "POST" ? { status: 201, json: { id: 11 } } : undefined;
    const { error, posts } = await send({ answer });
    expect(error?.name).toBe("PostRefused");
    expect(posts).toBe(0);
  });

  it.each<[string, Reply]>([
    ["500", { status: 500 }],
    ["a dropped connection", "drop"],
    ["an unreadable answer", { status: 201, body: "Thanks" }],
    ["a redirect", { status: 302 }],
  ])("says refused when saving the draft ends with %s", async (_, answered) => {
    const { error, posts } = await send({
      answer: (request) => (isWrite(request) ? answered : undefined),
    });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/Nothing was published/);
    expect(posts).toBe(0);
  });

  it("passes on why DEV refuses a draft", async () => {
    const { error } = await send({
      answer: (request) =>
        isWrite(request)
          ? { status: 422, json: refusal("Tag list is too long") }
          : undefined,
    });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/It said: Tag list is too long\.$/);
  });

  it.each([
    "Title has already been used in the last five minutes",
    "Canonical url has already been taken. Email x@dev.to for further details.",
  ])("doesn't claim refused when the article may be there: %s", async (why) => {
    const { error } = await send({
      answer: (request) =>
        isWrite(request) ? { status: 422, json: refusal(why) } : undefined,
    });
    expect(error?.name).toBe("Unclear");
    expect(error?.message).toMatch(/may be online/);
  });

  /** DEV's lists, with this delivery's article in one of them. */
  const listed =
    (published: () => boolean | undefined) =>
    (request: Received): Reply | undefined => {
      if (!request.path.startsWith("/api/articles/me/")) return undefined;
      const state = published();
      const wanted = request.path.includes("/me/published");
      const mine = {
        id: 11,
        published: state,
        url: state ? LIVE : `${LIVE}-temp-slug-1`,
        body_markdown: `${MARK}\n\nAn older text`,
      };
      const other = { id: 9, published: wanted, body_markdown: "Other" };
      return { json: state === wanted ? [other, mine] : [other] };
    };

  it("goes on with the draft that is there", async () => {
    const { paths, result, article } = await send({
      answer: listed(() => false),
    });
    expect(paths).toEqual([
      ...LOOKUP,
      "PUT /api/articles/11",
      "PUT /api/articles/11",
    ]);
    expect(article.published).toBe(false);
    expect(article.body_markdown).toContain(WHOLE_INPUT.markdown);
    expect(result).toEqual({ id: "11", url: LIVE });
  });

  it("writes nothing when the article is online already", async () => {
    const { paths, result } = await send({ answer: listed(() => true) });
    expect(paths).toEqual(LOOKUP.slice(0, 1));
    expect(result).toEqual({ id: "11", url: LIVE });
  });

  /** A publishing that ends without a clear answer, `attempts` times. */
  async function unclear(
    states: (boolean | undefined)[],
    attempts: number = 1,
  ) {
    let state: boolean | undefined;
    let tries = 0;
    const lists = listed(() => state);
    return send({
      answer: (request) => {
        if (isPost(request)) {
          state = states[tries];
          return ++tries <= attempts ? { status: 500 } : undefined;
        }
        return lists(request);
      },
    });
  }

  it("is sent when the article turns out to be online", async () => {
    const { result, posts } = await unclear([true]);
    expect(result).toEqual({ id: "11", url: LIVE });
    expect(posts).toBe(1);
  });

  it("tries once more while the article is still a draft", async () => {
    const { result, posts } = await unclear([false]);
    expect(result).toEqual({ id: "11", url: LIVE });
    expect(posts).toBe(2);
  });

  it("is unclear after a second attempt that left a draft", async () => {
    const { error, posts } = await unclear([false, false], 2);
    expect(error?.name).toBe("Unclear");
    expect(posts).toBe(2);
  });

  it("is sent when the second attempt turns out to be online", async () => {
    const { result, posts } = await unclear([false, true], 2);
    expect(result).toEqual({ id: "11", url: LIVE });
    expect(posts).toBe(2);
  });

  it("never says refused for a second attempt that DEV refuses", async () => {
    let tries = 0;
    const lists = listed(() => false);
    const { error } = await send({
      answer: (request) => {
        if (isPost(request)) return { status: ++tries === 1 ? 500 : 429 };
        return lists(request);
      },
    });
    expect(error?.name).toBe("Unclear");
  });

  it("is unclear when DEV can't say how the article stands", async () => {
    const { error, posts } = await unclear([undefined]);
    expect(error?.name).toBe("Unclear");
    expect(posts).toBe(1);
  });

  it.each([
    "http://masthead.example/m/1",
    "https://127.0.0.1/m/1",
    "https://switchboard.local/m/1",
  ])("sends nothing with a cover DEV can't reach: %s", async (url) => {
    const media = [{ ...WHOLE_INPUT.media[0], url }];
    const { error, requests } = await send({ input: { media } });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/public/);
    expect(requests).toHaveLength(0);
  });

  it("sends nothing with a video", async () => {
    const media = [{ ...WHOLE_INPUT.media[0], kind: "VIDEO" as const }];
    const { error, requests } = await send({ input: { media } });
    expect(error?.name).toBe("PostRefused");
    expect(requests).toHaveLength(0);
  });

  it.each([
    ["a draft", { published_at: null }],
    ["no time of publishing", { published_at: undefined }],
    ["a temporary address", { url: `${LIVE}-temp-slug-4711` }],
  ])("doesn't claim success or refusal for %s", async (_, more) => {
    const { error } = await send({
      answer: (request) =>
        isPost(request) ? { json: { ...ARTICLE, ...more } } : undefined,
    });
    expect(error?.name).toBe("Unclear");
  });

  it("fails without an answer to the lists, and saves nothing", async () => {
    const answer = (request: Received) =>
      request.method === "GET" ? { status: 500 } : undefined;
    await using server = await startPlatform(
      (request) => answer(request) ?? reply(request),
    );
    const input = { ...WHOLE_INPUT, media: [] };
    const error = await errorOf(publish(server.address, input));
    expect(error.name).toBe("Unclear");
    expect(server.requests).toHaveLength(1);
  });

  it("is called DEV", () => {
    expect(dev.displayName).toBe("Masthead: DEV");
  });
});
