import type { PublishInput } from "../../integrations/types.js";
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

const publish = (address: string, input: PublishInput) => {
  DEV_API.address = address;
  return runPublish(devPublishAction, { apiKey: ` ${KEY}\n` }, input);
};

const isPost = ({ method, path }: Received) =>
  method === "POST" && path === "/api/articles";

function reply(request: Received): Reply {
  if (isPost(request)) return { status: 201, json: ARTICLE };
  if (request.path === "/api/users/me") {
    return { json: { id: 1, username: "anna" } };
  }
  return { status: 404 };
}

const refusal = (error: string) => ({ error, status: 422 });

/** The article that was sent. */
async function sent(more: Partial<PublishInput> = {}) {
  await using server = await startPlatform(reply);
  const media = [{ ...WHOLE_INPUT.media[0], url: COVER }];
  await publish(server.address, { ...WHOLE_INPUT, media, ...more });
  const [request] = server.requests;
  const { article } = JSON.parse(request.body.toString()) as {
    article: Record<string, unknown>;
  };
  return { article, request, requests: server.requests.length };
}

/** What a publication fails with, and how many requests it made. */
async function failure(more: Partial<PublishInput>, answer: Reply = {}) {
  await using server = await startPlatform(() => answer);
  const media = [{ ...WHOLE_INPUT.media[0], url: COVER }];
  const input = { ...WHOLE_INPUT, media, ...more };
  const error = await errorOf(publish(server.address, input));
  return { error, requests: server.requests.length };
}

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

  it("sends one request with the article as approved", async () => {
    const { article, request, requests } = await sent();
    expect(requests).toBe(1);
    expect(request.headers).toMatchObject({
      "api-key": KEY,
      accept: "application/vnd.forem.api-v1+json",
    });
    expect(article).toEqual({
      title: WHOLE_INPUT.title,
      body_markdown: WHOLE_INPUT.markdown,
      published: true,
      tags: ["harbour", "sunrise"],
      description: WHOLE_INPUT.excerpt,
      canonical_url: WHOLE_INPUT.canonicalUrl,
      main_image: COVER,
    });
  });

  it("sends the first four tags, in the form DEV takes", async () => {
    const tags = ["Web Dev", "c++", "web-dev", "#", "Über", "node.js", "five"];
    const { article } = await sent({ tags });
    expect(article.tags).toEqual(["webdev", "cpp", "über", "nodejs"]);
  });

  it("leaves out what the post doesn't have", async () => {
    const more = { media: [], tags: [], excerpt: "", canonicalUrl: undefined };
    const { article } = await sent(more);
    expect(Object.keys(article)).toEqual([
      "title",
      "body_markdown",
      "published",
    ]);
  });

  it.each([
    ["---\npublished: false\n---\nText", "***\npublished: false\n---\nText"],
    ["\n  ---\ntitle: Other\n---\n", "\n  ***\ntitle: Other\n---\n"],
    // Not `***-`, which would be letters in place of a line.
    ["----\npublished: false\n----", "***\npublished: false\n----"],
  ])("never lets the text change the article: %j", async (markdown, safe) => {
    // DEV reads a block between `---` at the start as settings.
    const { article } = await sent({ markdown });
    expect(article.body_markdown).toBe(safe);
  });

  it.each(["---\nA line, and no second one", "---really---, he said"])(
    "leaves other dashes alone: %j",
    async (markdown) => {
      const { article } = await sent({ markdown });
      expect(article.body_markdown).toBe(markdown);
    },
  );

  it.each([
    "Title has already been used in the last five minutes",
    "Canonical url has already been taken. Email x@dev.to for further details.",
  ])("doesn't claim refused when the article may be there: %s", async (why) => {
    const answer = { status: 422, json: refusal(why) };
    const { error } = await failure({}, answer);
    expect(error.name).toBe("Unclear");
    expect(error.message).toMatch(/may be online/);
  });

  it.each([
    "http://masthead.example/m/1",
    "https://127.0.0.1/m/1",
    "https://switchboard.local/m/1",
  ])("sends nothing with a cover DEV can't reach: %s", async (url) => {
    const media = [{ ...WHOLE_INPUT.media[0], url }];
    const { error, requests } = await failure({ media });
    expect(error.name).toBe("PostRefused");
    expect(error.message).toMatch(/public/);
    expect(requests).toBe(0);
  });

  it("sends nothing with a video", async () => {
    const media = [{ ...WHOLE_INPUT.media[0], kind: "VIDEO" as const }];
    const { error, requests } = await failure({ media });
    expect(error.name).toBe("PostRefused");
    expect(requests).toBe(0);
  });

  it("is called DEV", () => {
    expect(dev.displayName).toBe("Masthead: DEV");
  });

  it("keeps templates and HTML in the text from being run", async () => {
    const markdown = "Write {{ name }} and Vec<String>, or `{{ x }} <b>`.";
    const { article } = await sent({ markdown });
    expect(article.body_markdown).toBe(
      "Write {% raw %}{{{% endraw %} name }} and Vec&lt;String>, or `{{ x }} <b>`.",
    );
  });

  it("guards settings that start with other spaces", async () => {
    const markdown = "\u0085---\u0085\npublished: false\n---";
    const { article } = await sent({ markdown });
    expect(article.body_markdown).toBe(
      "\u0085***\u0085\npublished: false\n---",
    );
  });

  it("names C# and C++ apart from C", async () => {
    const { article } = await sent({ tags: ["C#", "C++", "C", "F#"] });
    expect(article.tags).toEqual(["csharp", "cpp", "c", "fsharp"]);
  });

  it.each([
    ["a draft", { published_at: null }],
    ["no time of publishing", { published_at: undefined }],
    [
      "a temporary address",
      { url: "https://dev.to/anna/a-title-temp-slug-4711" },
    ],
  ])("doesn't claim success or refusal for %s", async (_, more) => {
    const answer = { status: 201, json: { ...ARTICLE, ...more } };
    const { error } = await failure({}, answer);
    expect(error.name).toBe("Unclear");
  });
});
