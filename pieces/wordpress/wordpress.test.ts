import type { PublishInput } from "../../integrations/types.js";
import {
  PNG,
  type Received,
  type Reply,
  runPublish,
  startPlatform,
  testsOfConnection,
  testsOfPublishing,
  WHOLE_INPUT,
} from "../shared/testing.js";
import { wordpressPublishAction } from "./lib/actions/publish.js";
import { wordpressAuth } from "./lib/auth.js";

const PASSWORD = "abcd EFGH 4711 ijkl mnop QRST";
const LIVE = "https://blog.example.com/a-title/";

const signIn = (address: string, more = {}) => ({
  address,
  username: "anna",
  applicationPassword: PASSWORD,
  ...more,
});

const publish = (address: string, input: PublishInput, more = {}) =>
  runPublish(wordpressPublishAction, signIn(address, more), input);

/** The route that was asked for, however the address writes it. */
function routeOf({ path }: Received) {
  const url = new URL(path, "http://localhost");
  const route = url.searchParams.get("rest_route");
  return route ?? url.pathname.replace(/^\/(?:wp-json|api)/, "");
}

const isPost = (request: Received) =>
  request.method === "POST" && routeOf(request) === "/wp/v2/posts";

const ME = {
  name: "Anna",
  capabilities: { publish_posts: true, upload_files: true },
};

/** A site on which everything works, with its REST address in a header. */
function site(root = "/wp-json/") {
  return (request: Received): Reply => {
    const route = routeOf(request);
    if (request.method === "HEAD") {
      const link = `<http://${request.headers.host}${root}>; rel="https://api.w.org/"`;
      return { headers: { link } };
    }
    if (isPost(request)) {
      return {
        status: 201,
        json: { id: 11, status: "publish", link: LIVE },
      };
    }
    if (route === "/wp/v2/users/me") return { json: ME };
    if (route === "/wp/v2/media") return { status: 201, json: { id: 22 } };
    if (route === "/wp/v2/tags" && request.method === "GET") {
      return { json: [{ id: 33, name: "Harbour" }] };
    }
    if (route === "/wp/v2/tags") return { status: 201, json: { id: 44 } };
    return { status: 404 };
  };
}

const reply = site();
const refusal = (message: string) => ({ code: "rest_refused", message });

/** Publishes with one cover to a site with some answers of its own. */
async function send({
  input = {},
  signInMore = {},
  answer = () => undefined,
  platform = reply,
}: {
  input?: Partial<PublishInput>;
  signInMore?: Record<string, unknown>;
  answer?: (request: Received) => Reply | undefined;
  platform?: (request: Received) => Reply;
} = {}) {
  await using server = await startPlatform((request) => {
    if (request.path === "/m/1") return { body: PNG };
    return answer(request) ?? platform(request);
  });
  const media = [{ ...WHOLE_INPUT.media[0], url: `${server.address}/m/1` }];
  const all = { ...WHOLE_INPUT, media, ...input };
  const done = publish(server.address, all, signInMore);
  const [result] = await Promise.allSettled([done]);
  const requests = server.requests.filter(({ path }) => path !== "/m/1");
  const post = requests.find(isPost);
  return {
    result: result.status === "fulfilled" ? result.value : undefined,
    error: result.status === "rejected" ? (result.reason as Error) : undefined,
    requests,
    paths: requests.map(({ method, path }) => `${method} ${path}`),
    post: post && (JSON.parse(post.body.toString()) as Record<string, unknown>),
  };
}

describe("the WordPress piece", () => {
  testsOfPublishing({
    publish,
    isPost,
    reply,
    published: { id: "11", url: LIVE },
    refusal,
    secrets: [PASSWORD],
    loadsMedia: true,
    sendsAlt: true,
    sendsCanonical: true,
  });

  testsOfConnection({
    auth: wordpressAuth,
    fields: (address) => signIn(address),
    isPost,
    reply,
    refusal,
    secrets: [PASSWORD],
    account: (address) => `Anna on ${new URL(address).host}`,
  });

  it("uploads the cover with its alt text, finds the tags, then posts once", async () => {
    const { paths, post, requests } = await send();
    expect(paths).toEqual([
      "HEAD /",
      "POST /wp-json/wp/v2/media",
      "GET /wp-json/wp/v2/tags?search=harbour&per_page=100",
      "GET /wp-json/wp/v2/tags?search=sunrise&per_page=100",
      "POST /wp-json/wp/v2/tags",
      "POST /wp-json/wp/v2/posts",
    ]);
    const basic = `Basic ${Buffer.from(`anna:${PASSWORD}`).toString("base64")}`;
    for (const { method, headers } of requests) {
      // Nothing to hide for finding the REST address.
      expect(headers.authorization).toBe(method === "HEAD" ? undefined : basic);
    }
    const upload = requests[1].body.toString();
    expect(upload).toContain('name="file"; filename="image.png"');
    expect(upload).toContain(
      `name="alt_text"\r\n\r\n${WHOLE_INPUT.media[0].alt}`,
    );
    expect(post).toEqual({
      title: WHOLE_INPUT.title,
      content: `<!-- wp:html -->\n${WHOLE_INPUT.html}\n<p>First published at <a href="https://example.com/original">https://example.com/original</a></p>\n<!-- /wp:html -->`,
      excerpt: WHOLE_INPUT.excerpt,
      status: "publish",
      tags: [33, 44],
      featured_media: 22,
    });
  });

  it("leaves out the line about the original when the setting says so", async () => {
    const off = { signInMore: { firstPublishedLine: false } };
    const { post } = await send(off);
    expect(post?.content).not.toContain("First published");
  });

  it("writes the original address so that it can't break out of the page", async () => {
    const canonicalUrl = 'https://example.com/a?b=1&c="<x>';
    const { post } = await send({ input: { canonicalUrl } });
    expect(post?.content).toContain(
      'href="https://example.com/a?b=1&amp;c=&quot;&lt;x&gt;"',
    );
  });

  it("keeps square brackets from becoming shortcodes", async () => {
    const html = "<p>Use [gallery] here</p>";
    const { post } = await send({ input: { html } });
    expect(post?.content).toContain("<p>Use &#91;gallery] here</p>");
  });

  it.each(["/?rest_route=/", "/api/"])(
    "finds the REST address at %s",
    async (root) => {
      const { result, paths } = await send({ platform: site(root) });
      expect(result).toEqual({ id: "11", url: LIVE });
      expect(paths.at(-1)).toBe(
        root === "/api/"
          ? "POST /api/wp/v2/posts"
          : "POST /?rest_route=%2Fwp%2Fv2%2Fposts",
      );
    },
  );

  it("takes the usual fallback when the site names no REST address", async () => {
    const answer = ({ method }: Received) =>
      method === "HEAD" ? {} : undefined;
    const { result, paths } = await send({ answer });
    expect(result).toBeDefined();
    expect(paths.at(-1)).toBe("POST /?rest_route=%2Fwp%2Fv2%2Fposts");
  });

  it("sends no password to another server than the one entered", async () => {
    const link =
      '<https://elsewhere.example/wp-json/>; rel="https://api.w.org/"';
    const answer = ({ method }: Received) =>
      method === "HEAD" ? { headers: { link } } : undefined;
    const { error, requests } = await send({ answer });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/https:\/\/elsewhere\.example/);
    expect(requests).toHaveLength(1);
  });

  it("says when the site has moved", async () => {
    const headers = { location: "https://www.example.com/" };
    const answer = ({ method }: Received) =>
      method === "HEAD" ? { status: 301, headers } : undefined;
    const { error, requests } = await send({ answer });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/moved to https:\/\/www\.example\.com/);
    expect(requests).toHaveLength(1);
  });

  it("takes the tag that is there already", async () => {
    const answer = (request: Received) =>
      routeOf(request) === "/wp/v2/tags" && request.method === "POST"
        ? {
            status: 400,
            json: {
              code: "term_exists",
              data: { status: 400, term_id: 55 },
            },
          }
        : undefined;
    const { post } = await send({ answer });
    expect(post?.tags).toEqual([33, 55]);
  });

  it("reads tag names as WordPress writes them", async () => {
    const answer = (request: Received) =>
      routeOf(request) === "/wp/v2/tags"
        ? { json: [{ id: 66, name: "Food &amp; Drink" }] }
        : undefined;
    const input = { tags: ["Food & drink"] };
    const { post } = await send({ answer, input });
    expect(post?.tags).toEqual([66]);
  });

  it("posts nothing when a tag can't be created", async () => {
    const answer = (request: Received) =>
      routeOf(request) === "/wp/v2/tags" && request.method === "POST"
        ? { status: 403, json: refusal("Not allowed") }
        : undefined;
    const { error, post } = await send({ answer });
    expect(error?.name).toBe("PostRefused");
    expect(post).toBeUndefined();
  });

  it.each(["draft", "pending", "future", undefined])(
    "doesn't claim success or refusal for a post saved as %s",
    async (status) => {
      const answer = (request: Received) =>
        isPost(request)
          ? { status: 201, json: { id: 11, status, link: LIVE } }
          : undefined;
      const { error } = await send({ answer });
      expect(error?.name).toBe("Unclear");
    },
  );

  it.each([
    ["publish_posts", { upload_files: true }],
    ["upload_files", { publish_posts: true }],
  ])("refuses a user without %s", async (_, capabilities) => {
    await using server = await startPlatform((request) =>
      routeOf(request) === "/wp/v2/users/me"
        ? { json: { name: "Anna", capabilities } }
        : reply(request),
    );
    const given = { auth: signIn(server.address) } as never;
    const result = await wordpressAuth.validate?.(given);
    expect(result).toEqual({
      valid: false,
      error: expect.stringMatching(/Author/) as string,
    });
  });
});
