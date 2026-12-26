import type { PublishInput } from "../../integrations/types.js";
import { medium } from "../../integrations/medium/module.js";
import {
  errorOf,
  PNG,
  type Received,
  type Reply,
  runPublish,
  startPlatform,
  testsOfConnection,
  testsOfPublishing,
  WHOLE_INPUT,
} from "../shared/testing.js";
import { MEDIUM_API } from "./lib/api.js";
import { mediumPublishAction } from "./lib/actions/publish.js";
import { mediumAuth } from "./lib/auth.js";

const TOKEN = "medium-4711-geheim";
const LIVE = "https://medium.com/@anna/a-title-e6f36a";
const STORY = { id: "11", url: LIVE, publishStatus: "public" };
const IMAGE_URL = "https://cdn-images-1.medium.com/proxy/1*abc.png";

const publish = (address: string, input: PublishInput) => {
  MEDIUM_API.address = address;
  return runPublish(mediumPublishAction, { token: ` ${TOKEN}\n` }, input);
};

const isPost = ({ method, path }: Received) =>
  method === "POST" && path === "/v1/users/a1%2Fb/posts";

function reply(request: Received): Reply {
  if (isPost(request)) {
    return { status: 201, json: { data: STORY } };
  }
  if (request.path === "/v1/me") {
    const data = { id: "a1/b", username: "anna", name: "Anna Lee" };
    return { json: { data } };
  }
  if (request.path === "/v1/images") {
    return { status: 201, json: { data: { url: IMAGE_URL } } };
  }
  return { status: 404 };
}

const refusal = (message: string) => ({
  errors: [{ message, code: 6003 }],
});

async function send(more: Partial<PublishInput> = {}) {
  await using server = await startPlatform((request) =>
    request.path === "/m/1" ? { body: PNG } : reply(request),
  );
  const media = [{ ...WHOLE_INPUT.media[0], url: `${server.address}/m/1` }];
  const done = publish(server.address, { ...WHOLE_INPUT, media, ...more });
  const [result] = await Promise.allSettled([done]);
  const requests = server.requests.filter(({ path }) => path !== "/m/1");
  const post = requests.find(isPost);
  return {
    error: result.status === "rejected" ? (result.reason as Error) : undefined,
    requests,
    post: post && (JSON.parse(post.body.toString()) as Record<string, unknown>),
  };
}

describe("the Medium piece", () => {
  testsOfPublishing({
    publish,
    isPost,
    reply,
    published: { id: "11", url: LIVE },
    refusal,
    secrets: [TOKEN],
    loadsMedia: true,
    sendsAlt: true,
    sendsCanonical: true,
  });

  testsOfConnection({
    auth: mediumAuth,
    fields: (address) => {
      MEDIUM_API.address = address;
      return { token: TOKEN };
    },
    isPost,
    reply,
    refusal,
    secrets: [TOKEN],
    account: () => "Anna Lee (@anna)",
  });

  it("uploads the cover, then posts once, as approved", async () => {
    const { requests, post } = await send();
    expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "GET /v1/me",
      "POST /v1/images",
      "POST /v1/users/a1%2Fb/posts",
    ]);
    expect(requests[0].headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(requests[1].body.toString("latin1")).toContain(
      'name="image"; filename="image.png"',
    );
    expect(post).toEqual({
      title: WHOLE_INPUT.title,
      contentFormat: "html",
      content: `<h1>${WHOLE_INPUT.title}</h1>\n<figure><img src="${IMAGE_URL}" alt="${WHOLE_INPUT.media[0].alt}"></figure>\n${WHOLE_INPUT.html}`,
      tags: ["harbour", "sunrise"],
      canonicalUrl: WHOLE_INPUT.canonicalUrl,
      publishStatus: "public",
    });
  });

  it("writes the title and the alt text so that they stay text", async () => {
    const alt = 'A "quoted" <word> & more';
    const media = [{ ...WHOLE_INPUT.media[0], alt }];
    await using server = await startPlatform((request) =>
      request.path === "/m/1" ? { body: PNG } : reply(request),
    );
    await publish(server.address, {
      ...WHOLE_INPUT,
      title: "<script> & co",
      media: [{ ...media[0], url: `${server.address}/m/1` }],
    });
    const post = JSON.parse(server.requests.at(-1)!.body.toString()) as {
      content: string;
    };
    expect(post.content).toContain("<h1>&lt;script&gt; &amp; co</h1>");
    expect(post.content).toContain(
      'alt="A &quot;quoted&quot; &lt;word&gt; &amp; more"',
    );
  });

  it("sends five tags at most", async () => {
    const tags = ["a", "b", " ", "c", "d", "e", "f"];
    const { post } = await send({ tags });
    expect(post?.tags).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("sends nothing with WebP, which Medium doesn't take", async () => {
    const media = [{ ...WHOLE_INPUT.media[0], mimeType: "image/webp" }];
    const { error, requests } = await send({ media });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/WEBP/);
    expect(requests).toHaveLength(0);
  });

  it.each(["draft", "unlisted", undefined])(
    "doesn't claim success or refusal for a story saved as %s",
    async (publishStatus) => {
      const data = { ...STORY, publishStatus };
      await using server = await startPlatform((request) =>
        isPost(request) ? { status: 201, json: { data } } : reply(request),
      );
      const input = { ...WHOLE_INPUT, media: [] };
      const error = await errorOf(publish(server.address, input));
      expect(error.name).toBe("Unclear");
    },
  );

  it("never says refused on a second try, as it can't look", async () => {
    await using server = await startPlatform(() => ({ status: 401 }));
    const input = { ...WHOLE_INPUT, media: [], repeat: true };
    const error = await errorOf(publish(server.address, input));
    expect(error.name).toBe("Unclear");
    expect(error.message).toMatch(/earlier try/);
  });
});

/** The same input gives a problem before the review: see `lib/compose`. */
describe("what the module says of it", () => {
  const { title, tags } = medium.content;

  it("is sent as it is, and Medium's own rules apply to it", async () => {
    // The piece cuts neither: what Medium then ignores is what is noted.
    const long = "a".repeat(101);
    const given = ["one", "b".repeat(26), "three", "four"];
    const { post } = await send({ title: long, tags: given });
    expect(post).toMatchObject({ title: long, tags: given });
    expect(title!.count(long)).toBeGreaterThan(title!.max);
    expect(tags!.lost(given, "")).toMatchObject({
      tooMany: ["four"],
      tooLong: [given[1]],
    });
  });
});
