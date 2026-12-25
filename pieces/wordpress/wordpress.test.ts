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
import { isCertain } from "../shared/errors.js";
import { markOf } from "../shared/mark.js";
import { wordpressPublishAction } from "./lib/actions/publish.js";
import { wordpressAuth } from "./lib/auth.js";

const PASSWORD = "abcd EFGH 4711 ijkl mnop QRST";
const BASIC = `Basic ${Buffer.from(`anna:${PASSWORD}`).toString("base64")}`;
const LIVE = "https://blog.example.com/a-title/";

const STATES = "status=publish%2Cfuture%2Cdraft%2Cpending%2Cprivate";
const LOOKS = [
  `GET /wp-json/wp/v2/posts?${STATES}&context=edit&orderby=id&order=asc&search=${encodeURIComponent(
    markOf("delivery-1").slice(5, -4),
  )}`,
  `GET /wp-json/wp/v2/posts?${STATES}&context=edit&orderby=id&per_page=50&_fields=id%2Cstatus%2Cpassword%2Clink%2Ccontent.raw`,
];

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

/**
 * What WordPress 7.2 answers to somebody it doesn't know who asks for more than
 * published posts: it checks the parameters before the sign-in.
 */
const NOT_SIGNED_IN: Reply = {
  status: 400,
  json: {
    code: "rest_invalid_param",
    message: "Invalid parameter(s): status",
    data: {
      status: 400,
      params: { status: "Status is forbidden." },
      details: {
        status: {
          code: "rest_forbidden_status",
          message: "Status is forbidden.",
          data: { status: 401 },
        },
      },
    },
  },
};

/** A site on which everything works, with its REST address in a header. */
function site(root = "/wp-json/") {
  return (request: Received): Reply => {
    const route = routeOf(request);
    if (request.method === "HEAD") {
      const link = `<http://${request.headers.host}${root}>; rel="https://api.w.org/"`;
      return { headers: { link } };
    }
    if (request.method === "GET" && request.path === root) return { json: {} };
    if (route === "/wp/v2/posts" && request.method === "GET") {
      const isAnna = request.headers.authorization === BASIC;
      return isAnna ? { json: [] } : NOT_SIGNED_IN;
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
    // The front page, its REST address, the search and the newest posts.
    lookUps: 4,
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
      "GET /wp-json/",
      ...LOOKS,
      "POST /wp-json/wp/v2/media",
      "GET /wp-json/wp/v2/tags?search=harbour&per_page=100",
      "GET /wp-json/wp/v2/tags?search=sunrise&per_page=100",
      "POST /wp-json/wp/v2/tags",
      "POST /wp-json/wp/v2/posts",
    ]);
    for (const [at, { headers }] of requests.entries()) {
      // Nothing to hide for finding the REST address.
      expect(headers.authorization).toBe(at < 2 ? undefined : BASIC);
    }
    const upload = requests[4].body.toString();
    expect(upload).toContain('name="file"; filename="image.png"');
    expect(upload).toContain(
      `name="alt_text"\r\n\r\n${WHOLE_INPUT.media[0].alt}`,
    );
    expect(post).toEqual({
      title: WHOLE_INPUT.title,
      content: `<!-- wp:html -->\n${markOf("delivery-1")}\n${WHOLE_INPUT.html}\n<p>First published at <a href="https://example.com/original">https://example.com/original</a></p>\n<!-- /wp:html -->`,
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

  it("writes the title and the summary so that they stay text", async () => {
    const title = "<script>alert(1)</script> & co";
    const excerpt = 'A <b> "word"';
    const { post } = await send({ input: { title, excerpt } });
    expect(post?.title).toBe("&lt;script&gt;alert(1)&lt;/script&gt; &amp; co");
    expect(post?.excerpt).toBe("A &lt;b&gt; &quot;word&quot;");
  });

  it.each([undefined, "https://blog.example.com/a-title/"])(
    "names no original for a main post, given %s",
    async (canonicalUrl) => {
      const input = { role: "MAIN" as const, canonicalUrl };
      const { post } = await send({ input });
      expect(post?.content).not.toContain("First published");
    },
  );

  it("tries the other REST address when /wp-json/ isn't there", async () => {
    const answer = (request: Received) =>
      request.path === "/wp-json/" ? { status: 404 } : undefined;
    const { result, paths } = await send({ answer });
    expect(result).toBeDefined();
    expect(paths.at(-1)).toBe("POST /?rest_route=%2Fwp%2Fv2%2Fposts");
  });

  it("keeps the folder in the address it advises", async () => {
    const link =
      '<https://elsewhere.example/blog/wp-json/>; rel="https://api.w.org/"';
    const answer = ({ method }: Received) =>
      method === "HEAD" ? { headers: { link } } : undefined;
    const { error } = await send({ answer });
    expect(error?.message).toContain("Enter https://elsewhere.example/blog as");
  });

  const isDeletion = ({ method }: Received) => method === "DELETE";

  it.each<[string, (request: Received) => boolean]>([
    ["the post", isPost],
    [
      "a tag",
      (request) =>
        request.method === "POST" && routeOf(request) === "/wp/v2/tags",
    ],
  ])("deletes the picture when %s is refused", async (_, isRefused) => {
    const answer = (request: Received) => {
      if (isDeletion(request)) return { json: { deleted: true } };
      return isRefused(request)
        ? { status: 403, json: refusal("Not allowed") }
        : undefined;
    };
    const { error, paths } = await send({ answer });
    expect(error?.name).toBe("PostRefused");
    expect(paths.at(-1)).toBe("DELETE /wp-json/wp/v2/media/22?force=true");
  });

  it.each<[string, Reply]>([
    ["500", { status: 500 }],
    ["a dropped connection", "drop"],
    ["an unreadable answer", { status: 201, json: {} }],
  ])("keeps the picture after %s", async (_, reply) => {
    const { paths } = await send({
      answer: (request) => (isPost(request) ? reply : undefined),
    });
    expect(paths.filter((path) => path.startsWith("DELETE"))).toEqual([]);
  });

  it.each<[string, Reply]>([
    ["is refused", { status: 403, json: refusal("Keep it") }],
    ["gets no answer", "drop"],
  ])("still says refused when the deletion %s", async (_, deletion) => {
    const { error } = await send({
      answer: (request) => {
        if (isDeletion(request)) return deletion;
        return isPost(request)
          ? { status: 400, json: refusal("Bad title") }
          : undefined;
      },
    });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/It said: Bad title\.$/);
  });

  it.each<[string, Reply]>([
    ["gets no answer", "drop"],
    ["is too large to read", { body: "x".repeat(6 * 1024 * 1024) }],
  ])("goes on when the check of /wp-json/ %s", async (_, answered) => {
    const answer = (request: Received) =>
      request.path === "/wp-json/" ? answered : undefined;
    const { result, paths } = await send({ answer });
    expect(result).toBeDefined();
    expect(paths.at(-1)).toBe("POST /wp-json/wp/v2/posts");
  });

  it.each([
    "/blog/index.php/wp-json/",
    "/blog/index.php?rest_route=/",
    "/blog/wp-json/",
  ])("advises the address of the site, not %s", async (path) => {
    const link = `<https://elsewhere.example${path}>; rel="https://api.w.org/"`;
    const answer = ({ method }: Received) =>
      method === "HEAD" ? { headers: { link } } : undefined;
    const { error } = await send({ answer });
    expect(error?.message).toContain("Enter https://elsewhere.example/blog as");
  });

  const contentOf = (raw: string) => ({ content: { raw } });
  const post = { id: 11, status: "publish", password: "", link: LIVE };
  const MINE = { ...post, ...contentOf(`<p>a</p>${markOf("delivery-1")}`) };
  const OTHER = { ...post, id: 7, ...contentOf("x") };

  /** A site with these posts that lists and searches them as WordPress does. */
  const siteWith =
    (all: (typeof MINE)[], { searchesText = true } = {}) =>
    (request: Received): Reply | undefined => {
      if (routeOf(request) !== "/wp/v2/posts" || request.method !== "GET") {
        return undefined;
      }
      const { searchParams: query } = new URL(request.path, "http://localhost");
      const words = query.get("search");
      const upwards = query.get("order") === "asc" ? 1 : -1;
      const posts = all
        .filter(
          ({ content }) =>
            words === null || (searchesText && content.raw.includes(words)),
        )
        .sort((one, other) => (one.id - other.id) * upwards);
      const fields = query.get("_fields")?.split(",");
      const wanted = posts.map(({ password, ...post }) =>
        !fields || fields.includes("password") ? { ...post, password } : post,
      );
      return { json: wanted.slice(0, Number(query.get("per_page") ?? 10)) };
    };

  it.each([false, true])(
    "sends nothing when the post is there already, repeat %s",
    async (repeat) => {
      const input = { repeat };
      const answer = siteWith([OTHER, MINE]);
      const { result, paths } = await send({ input, answer });
      expect(result).toEqual({ id: "11", url: LIVE });
      expect(paths.filter((path) => path.startsWith("POST"))).toEqual([]);
    },
  );

  const newer = Array.from({ length: 40 }, (_, at) => ({
    ...OTHER,
    id: 12 + at,
  }));

  it.each([false, true])(
    "finds the post on a site that searches titles only, repeat %s",
    async (repeat) => {
      const answer = siteWith([MINE, ...newer], { searchesText: false });
      const { result, paths } = await send({ input: { repeat }, answer });
      expect(result).toEqual({ id: "11", url: LIVE });
      expect(paths.filter((path) => path.startsWith("POST"))).toEqual([]);
    },
  );

  it.each([
    ["a draft", { status: "draft" }, true],
    ["another article", { link: `${LIVE}another/` }, true],
    ["another article", { link: `${LIVE}another/` }, false],
  ])(
    "takes the first post when somebody made %s from it: %o, search in texts %s",
    async (_, more, searchesText) => {
      const copies = Array.from({ length: 12 }, (_, at) => ({
        ...MINE,
        ...more,
        id: 30 + at,
      }));
      const answer = siteWith([...copies, MINE], { searchesText });
      const { result } = await send({ input: { repeat: true }, answer });
      expect(result).toEqual({ id: "11", url: LIVE });
    },
  );

  it.each<[string, Reply]>([
    ["is too large to read", { body: "x".repeat(6 * 1024 * 1024) }],
    ["gets no answer", "drop"],
  ])(
    "goes on without the newest posts on a first try only, if it %s",
    async (_, reply) => {
      const answer = ({ path }: Received) =>
        path.includes("per_page=50") ? reply : undefined;
      const { result } = await send({ answer });
      expect(result).toEqual({ id: "11", url: LIVE });
      const { error, paths } = await send({ input: { repeat: true }, answer });
      expect(error).toBeInstanceOf(Error);
      expect(isCertain(error)).toBe(false);
      expect(paths.filter((path) => path.startsWith("POST"))).toEqual([]);
    },
  );

  it.each([
    [{ status: "pending" }, true],
    [{ password: "secret" }, true],
    [{ password: "secret" }, false],
  ])(
    "makes no second one of a post that isn't public: %o, search in texts %s",
    async (more, searchesText) => {
      const answer = siteWith([{ ...MINE, ...more }], { searchesText });
      const { error, paths } = await send({ answer });
      expect(error?.name).toBe("Unclear");
      expect(error?.message).not.toContain("secret");
      expect(paths.filter((path) => path.startsWith("POST"))).toEqual([]);
    },
  );

  it.each<[string, Reply]>([
    ["is refused", { status: 403, json: refusal("No") }],
    ["has too many requests", { status: 429 }],
    ["can't be read", { body: "<p>Hello</p>" }],
  ])("never says refused on a second try whose search %s", async (_, reply) => {
    const { error, paths } = await send({
      input: { repeat: true },
      answer: (request) =>
        request.method === "GET" && routeOf(request) === "/wp/v2/posts"
          ? reply
          : undefined,
    });
    expect(error?.name).toBe("Unclear");
    expect(paths.filter((path) => path.startsWith("POST"))).toEqual([]);
  });

  describe.each([
    ["a wrong password", { signInMore: { applicationPassword: "wrong" } }],
    ["an unknown user", { signInMore: { username: "nobody" } }],
    [
      "a server that drops the sign-in",
      {
        answer: ({ headers }: Received) => {
          delete headers.authorization;
          return undefined;
        },
      },
    ],
  ])("with %s", (_, given) => {
    it.each([
      [false, "SignInExpired"],
      [true, "Unclear"],
    ])("advises about the sign-in, repeat %s", async (repeat, name) => {
      const { error, paths } = await send({ ...given, input: { repeat } });
      expect(error?.name).toBe(name);
      expect(error?.message).toMatch(
        /application password\..*Authorization header/,
      );
      expect(paths.filter((path) => path.startsWith("POST"))).toEqual([]);
    });
  });
});
