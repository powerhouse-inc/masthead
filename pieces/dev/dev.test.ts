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
import { dev as devModule } from "../../integrations/dev/module.js";
import { isCertain } from "../shared/errors.js";
import { markOf } from "../shared/mark.js";
import { lostInTitle, savedTitle } from "../../integrations/dev/title.js";
import { DEV_API } from "./lib/api.js";
import { devPublishAction } from "./lib/actions/publish.js";
import { devAuth } from "./lib/auth.js";

const KEY = "dev-4711-geheim";
const LIVE = "https://dev.to/anna/a-title-4k2j";
const PUBLISHED = {
  id: 11,
  url: LIVE,
  published_at: "2026-12-25T12:00:00Z",
};
const COVER = "https://masthead.example/m/1";
const MARK = markOf("delivery-1");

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
  title: WHOLE_INPUT.title,
  url: `${LIVE}-temp-slug-1`,
  body_html: html,
});

const SHOWN = renderMarkdown(WHOLE_INPUT.markdown).html;

/** DEV, which shows a draft as `html` says. */
const devWith =
  (html: string = SHOWN) =>
  (request: Received): Reply => {
    if (isPost(request)) {
      const { title } = articleOf(request);
      return { json: { ...PUBLISHED, title, body_html: html } };
    }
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
  "GET /api/articles/me/unpublished?per_page=50",
  "GET /api/articles/me/published?per_page=50",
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
    // The whole article again, so that only what was checked goes online.
    expect(articleOf(requests[3])).toEqual({ ...article, published: true });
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

  it.each<[string, string, string]>([
    [
      "asterisks that the approved page makes italic",
      "a*b*c stays",
      "<p>a*b*c stays</p>",
    ],
    [
      "a list that DEV doesn't know",
      "1) first\n2) second",
      "<p>1) first<br>\n2) second</p>",
    ],
    [
      "a fence in a quoted numbered list, with all of the code",
      "> 1. step\n>    ```\n>    x = 1\n>    ```",
      "<blockquote>\n<ol>\n<li>step</li>\n</ol>\n<p>```<br>\n x = 1</p>\n<pre><code>\n</code></pre>\n</blockquote>",
    ],
    ["a few signs of no meaning", "one two", "<p>one {} two;</p>"],
    [
      "many signs of Markdown",
      "one two",
      "<p>one **__~~``[]()##>>++--==||..!!:: two</p>",
    ],
  ])("publishes a draft that adds only %s", async (_, markdown, html) => {
    const { error, posts } = await shown(markdown, html);
    expect(error).toBeUndefined();
    expect(posts).toBe(1);
  });

  it.each<[string, string, string, RegExp]>([
    [
      "part of a table is gone",
      "| a | b |\n|---|---|\n| secretly | words |",
      "<table><tr><th>a</th><th>b</th></tr><tr><td>secretly</td></tr></table>",
      /lose or move text in a table/,
    ],
    [
      "code loses a character",
      "```\nsecretly <words>\n```",
      "<pre><code>secretly words&gt;</code></pre>",
      /lose or move text in a code block/,
    ],
    [
      "code in a quoted list loses a character",
      "> 1. step\n>    ```\n>    secretly_x\n>    ```",
      "<blockquote><ol><li>step</li></ol><p>```<br>secretlyx</p></blockquote>",
      /lose or move text in a code block/,
    ],
    [
      "part of a list is gone",
      "- secretly words\n- more",
      "<ul><li>secretly</li><li>more</li></ul>",
      /lose or move text in a list/,
    ],
    [
      "lines change places",
      "> secretly one\n\nand two",
      "<p>and two</p><blockquote><p>secretly one</p></blockquote>",
      /lose or move text in a (quote|paragraph)/,
    ],
    [
      "one of two equal parts is gone",
      "secretly words\n\nsecretly words",
      "<p>secretly words</p>",
      /lose or move text in a paragraph/,
    ],
    [
      "part of a heading is gone",
      "## secretly {{ words }}",
      "<h2>secretly</h2>",
      /lose or move text in a heading/,
    ],
    [
      "DEV adds words",
      "secretly words",
      "<p>secretly Unknown tag words</p>",
      /show something in a paragraph that the post doesn't have/,
    ],
    [
      "DEV shows its own signs around the text",
      "secretly words",
      "<p>{% raw %}secretly words{% endraw %}</p>",
      /show something in a paragraph/,
    ],
    [
      "DEV adds words at the end",
      "secretly words",
      "<p>secretly words</p><p>and more of them</p>",
      /show something in a paragraph/,
    ],
    [
      "DEV shows an error",
      "secretly words",
      "<p>Liquid syntax error: Unknown tag &#39;endraw&#39;</p>",
      /an error in place of the text/,
    ],
    [
      "DEV adds an error to the whole text",
      "secretly words",
      "<p>secretly words</p><p>Liquid syntax error</p>",
      /an error in place of the text/,
    ],
    ["the draft is empty", "secretly words", "", /lose or move text/],
  ])("doesn't publish when %s", async (_, markdown, html, message) => {
    const { error, posts } = await shown(markdown, html);
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(message);
    expect(error?.message).toMatch(/draft .* dashboard/);
    expect(error?.message).not.toContain("secretly");
    expect(posts).toBe(0);
  });

  it("checks a long and repetitive article quickly", async () => {
    const markdown = "ha ".repeat(20_000);
    const { posts } = await shown(markdown, renderMarkdown(markdown).html);
    expect(posts).toBe(1);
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

  /** DEV with these articles of the person's in its lists. */
  const holding =
    (...articles: Record<string, unknown>[]) =>
    ({ path }: Received): Reply | undefined => {
      if (!path.startsWith("/api/articles/me/")) return undefined;
      const published = path.includes("/me/published");
      return { json: articles.filter((one) => one.published === published) };
    };

  /** A draft that Masthead saved for an earlier try. */
  const EARLIER = {
    id: 11,
    published: false,
    published_at: null,
    title: WHOLE_INPUT.title,
    canonical_url: "https://dev.to/anna/a-title-temp-slug-1",
    body_markdown: `${markOf("an earlier delivery")}\n\nAn older text`,
  };

  it.each([
    ["the title", {}],
    [
      "the original address",
      { title: "Another", canonical_url: WHOLE_INPUT.canonicalUrl },
    ],
  ])("goes on with an earlier try's draft, found by %s", async (_, more) => {
    const { paths, article, result } = await send({
      answer: holding({ ...EARLIER, ...more }),
    });
    expect(paths).toEqual([
      ...LOOKUP,
      "PUT /api/articles/11",
      "PUT /api/articles/11",
    ]);
    expect(article.body_markdown).toContain(MARK);
    expect(article.body_markdown).toContain(WHOLE_INPUT.markdown);
    expect(result).toEqual({ id: "11", url: LIVE });
  });

  it.each([
    ["is the person's own", { body_markdown: "Mine" }],
    ["was online before", { published_at: "2026-01-01T00:00:00Z" }],
    ["is of another article", { title: "Another" }],
    ["is published", { published: true }],
  ])("leaves a draft that %s as it is", async (_, more) => {
    const { paths } = await send({
      answer: holding({ ...EARLIER, ...more }),
    });
    expect(paths).toContain("POST /api/articles");
  });

  it("takes this delivery's draft before an earlier one", async () => {
    const mine = { ...EARLIER, id: 11, body_markdown: MARK };
    const { paths } = await send({
      answer: holding({ ...EARLIER, id: 7 }, mine),
    });
    expect(paths).not.toContain("PUT /api/articles/7");
  });

  it("writes nothing when the article is online already", async () => {
    const { paths, result } = await send({ answer: listed(() => true) });
    expect(paths).toEqual(LOOKUP);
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
    expect(requests.filter(isWrite)).toHaveLength(0);
  });

  it("sends nothing with a video", async () => {
    const media = [{ ...WHOLE_INPUT.media[0], kind: "VIDEO" as const }];
    const { error, requests } = await send({ input: { media } });
    expect(error?.name).toBe("PostRefused");
    expect(requests.filter(isWrite)).toHaveLength(0);
  });

  it.each([
    ["a draft", { published_at: null }],
    ["no time of publishing", { published_at: undefined }],
    ["a temporary address", { url: `${LIVE}-temp-slug-4711` }],
  ])("doesn't claim success or refusal for %s", async (_, more) => {
    const { error } = await send({
      answer: (request) =>
        isPost(request)
          ? {
              json: {
                ...PUBLISHED,
                title: WHOLE_INPUT.title,
                body_html: SHOWN,
                ...more,
              },
            }
          : undefined,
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

  /** A second try, with this answer to the first request of each kind. */
  const again = (answer: (request: Received) => Reply | undefined) =>
    send({ input: { repeat: true }, answer });

  it.each<[string, Reply]>([
    ["is refused", { status: 401 }],
    ["has too many requests", { status: 429 }],
    ["is forbidden", { status: 403 }],
    ["gets no answer", "drop"],
  ])("never says refused on a second try whose look %s", async (_, answer) => {
    const { error, requests } = await again((request) =>
      request.method === "GET" ? answer : undefined,
    );
    // A refusal is reworded; a lost connection claims nothing anyway.
    expect(isCertain(error)).toBe(false);
    expect(requests.filter(isWrite)).toHaveLength(0);
  });

  it.each([
    ["isn't saved", { status: 422, json: refusal("No") }, undefined],
    ["fails the check", undefined, "<p>Gone</p>"],
  ])(
    "never says refused on a second try whose own draft %s",
    async (_, answer, html) => {
      const { error } = await send({
        input: { repeat: true },
        platform: devWith(html),
        answer: (request) =>
          (isWrite(request) ? answer : undefined) ??
          listed(() => false)(request),
      });
      expect(error?.name).toBe("Unclear");
    },
  );

  it("may say refused on a second try that finds nothing", async () => {
    const { error } = await send({
      input: { repeat: true },
      platform: devWith("<p>Gone</p>"),
    });
    expect(error?.name).toBe("PostRefused");
  });

  it("may say refused for the draft of an earlier delivery", async () => {
    const { error, paths } = await send({
      platform: devWith("<p>Gone</p>"),
      answer: holding(EARLIER),
    });
    expect(paths).toContain("PUT /api/articles/11");
    expect(error?.name).toBe("PostRefused");
  });

  it.each(["A → B × C²", "½ of it"])(
    "doesn't publish when DEV takes signs out of %j",
    async (title) => {
      const saved = { ...draftOf(SHOWN), title: savedTitle(title) };
      const { error, posts } = await send({
        input: { title },
        answer: (request) =>
          request.method === "POST" ? { status: 201, json: saved } : undefined,
      });
      expect(error?.name).toBe("PostRefused");
      for (const sign of lostInTitle(title)) {
        expect(error?.message).toContain(sign);
      }
      expect(error?.message).toMatch(/title/);
      expect(posts).toBe(0);
    },
  );

  it("takes a title whose spaces DEV tidies", async () => {
    const title = " Two  words ";
    const saved = { ...draftOf(SHOWN), title: "Two words" };
    const { posts } = await send({
      input: { title },
      answer: (request) => {
        if (isPost(request)) {
          return {
            json: { ...PUBLISHED, title: "Two words", body_html: SHOWN },
          };
        }
        return request.method === "POST"
          ? { status: 201, json: saved }
          : undefined;
      },
    });
    expect(posts).toBe(1);
  });

  it("finds an earlier draft by the title as DEV saved it", async () => {
    const draft = { ...EARLIER, title: "A B", canonical_url: null };
    const { paths } = await send({
      input: { title: "A → B", canonicalUrl: undefined },
      answer: holding(draft),
    });
    expect(paths).toContain("PUT /api/articles/11");
    expect(paths).not.toContain("POST /api/articles");
  });

  it.each<[string, object]>([
    ["shows another text", { body_html: "<p>Something else</p>" }],
    ["has another title", { title: "Another" }],
    ["has no text to compare", { body_html: undefined }],
  ])(
    "is unclear when the published article %s, without another try",
    async (_, more) => {
      const answered = {
        ...PUBLISHED,
        title: WHOLE_INPUT.title,
        body_html: SHOWN,
        ...more,
      };
      const lists = listed(() => true);
      let sent = false;
      const { error, posts } = await send({
        answer: (request) => {
          if (!isPost(request)) return sent ? lists(request) : undefined;
          sent = true;
          return { json: answered };
        },
      });
      expect(error?.name).toBe("Unclear");
      expect(error?.message).toMatch(/published/);
      expect(posts).toBe(1);
    },
  );

  it("says so when a second attempt publishes something else", async () => {
    let tries = 0;
    const lists = listed(() => tries > 1);
    const { error } = await send({
      answer: (request) => {
        if (!isPost(request)) return tries ? lists(request) : undefined;
        if (++tries === 1) return { status: 500 };
        const body_html = "<p>Something else</p>";
        return { json: { ...PUBLISHED, title: WHOLE_INPUT.title, body_html } };
      },
    });
    expect(error?.name).toBe("Unclear");
  });

  it("says what to do about a refusal", async () => {
    const { error } = await shown("secretly words", "<p>secretly</p>");
    expect(error?.message).toMatch(
      /in Masthead.*draft on DEV is updated by itself/,
    );
  });

  it("refuses what takes too much work to compare, with the reason", async () => {
    const markdown = "a".repeat(300_000);
    const started = performance.now();
    const { error } = await shown(markdown, `<p>*${markdown.slice(1)}</p>`);
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/too long or too repetitive/);
    // It takes under 2 s; the rest is for a busy computer.
    expect(performance.now() - started).toBeLessThan(10_000);
  });
});

/** The same input gives a problem before the review: see `lib/compose`. */
describe("what the module says of it", () => {
  const { title, tags } = devModule.content;

  it("names the tags that the piece leaves out or cuts", async () => {
    const given = ["x".repeat(31), "b", "c", "d", "e"];
    const { article } = await send({ input: { tags: given } });
    expect(tags!.lost(given, "")).toStrictEqual({
      tooMany: ["e"],
      tooLong: [],
      noLetters: [],
      shortened: [given[0]],
    });
    expect(article.tags).toStrictEqual(["x".repeat(30), "b", "c", "d"]);
  });

  it("refuses a title that DEV finds too long", async () => {
    const long = "a".repeat(129);
    expect(title!.count(long)).toBeGreaterThan(title!.max);
    const { error, posts } = await send({
      input: { title: long },
      answer: (request) =>
        request.method === "POST"
          ? { status: 422, json: refusal("Title is too long") }
          : undefined,
    });
    expect(error?.name).toBe("PostRefused");
    expect(posts).toBe(0);
  });
});
