import { ghost } from "../../integrations/ghost/module.js";
import { createHmac } from "node:crypto";
import type { PublishInput } from "../../integrations/types.js";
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
import { markOf } from "../shared/mark.js";
import { ghostPublishAction } from "./lib/actions/publish.js";
import { ghostAuth } from "./lib/auth.js";

const ID = "6489d3a1c0ffee0001aa11bb";
const SECRET = "9f".repeat(32);
const KEY = `${ID}:${SECRET}`;
const LIVE = "https://blog.example.com/a-title/";
const IMAGE_URL = "https://blog.example.com/content/images/image.png";

const POST = {
  id: "11",
  status: "published",
  visibility: "public",
  url: LIVE,
};

const LOOK = `/ghost/api/admin/posts/?filter=codeinjection_head%3A~%27${encodeURIComponent(
  markOf("delivery-1").slice(5, -4),
)}%27&limit=1&order=created_at%20asc&fields=id,status,visibility,url,codeinjection_head`;

const publish = (address: string, input: PublishInput) =>
  // As people paste them.
  runPublish(
    ghostPublishAction,
    { address: `${address}/ghost/`, adminKey: ` ${KEY}\n` },
    input,
  );

const isPost = ({ method, path }: Received) =>
  method === "POST" && path.startsWith("/ghost/api/admin/posts/");

function reply(request: Received): Reply {
  if (isPost(request)) {
    return { status: 201, json: { posts: [POST] } };
  }
  if (request.path === LOOK) return { json: { posts: [] } };
  switch (request.path) {
    case "/ghost/api/admin/images/upload/":
      return { status: 201, json: { images: [{ url: IMAGE_URL }] } };
    case "/ghost/api/admin/posts/?limit=1&fields=id":
      return { json: { posts: [] } };
    case "/ghost/api/admin/site/":
      return { json: { site: { title: "Lighthouse Daily" } } };
    default:
      return { status: 404 };
  }
}

const refusal = (message: string) => ({
  errors: [{ message, type: "ValidationError" }],
});

/** Publishes with one cover and tells what was sent. */
async function send(
  more: Partial<PublishInput> = {},
  answer: (request: Received) => Reply | undefined = () => undefined,
) {
  await using server = await startPlatform((request) => {
    if (request.path === "/m/1") return { body: PNG };
    return answer(request) ?? reply(request);
  });
  const media = [{ ...WHOLE_INPUT.media[0], url: `${server.address}/m/1` }];
  const done = publish(server.address, { ...WHOLE_INPUT, media, ...more });
  const [result] = await Promise.allSettled([done]);
  const requests = server.requests.filter(({ path }) => path !== "/m/1");
  const post = requests.find(isPost);
  return {
    result: result.status === "fulfilled" ? result.value : undefined,
    error: result.status === "rejected" ? (result.reason as Error) : undefined,
    requests,
    post:
      post &&
      (
        JSON.parse(post.body.toString()) as {
          posts: Record<string, unknown>[];
        }
      ).posts,
  };
}

/** Checks a token as Ghost does and returns its header and claims. */
function read(authorization = "") {
  const [scheme, token] = authorization.split(" ");
  expect(scheme).toBe("Ghost");
  const [header, claims, signature] = token.split(".");
  const expected = createHmac("sha256", Buffer.from(SECRET, "hex"))
    .update(`${header}.${claims}`)
    .digest("base64url");
  expect(signature).toBe(expected);
  const decode = (part: string) =>
    JSON.parse(Buffer.from(part, "base64url").toString()) as Record<
      string,
      unknown
    >;
  return { header: decode(header), claims: decode(claims), token };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("the Ghost piece", () => {
  testsOfPublishing({
    publish,
    isPost,
    reply,
    published: { id: "11", url: LIVE },
    refusal,
    secrets: [KEY, SECRET],
    loadsMedia: true,
    lookUps: 1,
    sendsAlt: true,
    sendsCanonical: true,
  });

  testsOfConnection({
    auth: ghostAuth,
    fields: (address) => ({ address, adminKey: KEY }),
    isPost,
    reply,
    refusal,
    secrets: [KEY, SECRET],
    account: () => "Lighthouse Daily",
  });

  it("uploads the cover, then posts once, as approved", async () => {
    const { requests, post } = await send();
    expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      `GET ${LOOK}`,
      "POST /ghost/api/admin/images/upload/",
      "POST /ghost/api/admin/posts/?source=html",
    ]);
    // No newsletter is named, so no email goes out.
    expect(post).toEqual([
      {
        title: WHOLE_INPUT.title,
        html: `<!--kg-card-begin: html-->\n${WHOLE_INPUT.html}\n<!--kg-card-end: html-->`,
        status: "published",
        visibility: "public",
        tags: [{ name: "harbour" }, { name: "sunrise" }],
        custom_excerpt: WHOLE_INPUT.excerpt,
        canonical_url: WHOLE_INPUT.canonicalUrl,
        feature_image: IMAGE_URL,
        feature_image_alt: WHOLE_INPUT.media[0].alt,
        codeinjection_head: markOf("delivery-1"),
      },
    ]);
    const upload = requests[1].body.toString("latin1");
    expect(upload).toContain('name="file"; filename="image.png"');
    expect(upload).toContain('name="purpose"\r\n\r\nimage');
  });

  it("signs every request with a fresh token that lasts five minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-25T12:00:00Z"));
    const { requests } = await send({}, () => {
      vi.advanceTimersByTime(1000);
      return undefined;
    });
    const tokens = requests.map(({ headers }) => read(headers.authorization));
    const start = Date.parse("2026-12-25T12:00:00Z") / 1000;
    for (const [at, { header, claims }] of tokens.entries()) {
      expect(header).toEqual({ alg: "HS256", typ: "JWT", kid: ID });
      expect(claims.aud).toBe("/admin/");
      expect(claims.exp).toBe((claims.iat as number) + 300);
      expect(claims.iat).toBeGreaterThanOrEqual(start + at);
    }
    expect(new Set(tokens.map(({ token }) => token)).size).toBe(3);
    expect(requests[0].headers["accept-version"]).toBe("v5.0");
  });

  it("never turns a tag into a hidden one", async () => {
    const { post } = await send({ tags: ["#harbour", " ", "harbour"] });
    expect(post?.[0].tags).toEqual([{ name: "harbour" }]);
  });

  it("doesn't quote a token that Ghost quotes", async () => {
    const { error } = await send({}, (request) =>
      isPost(request)
        ? {
            status: 422,
            json: refusal(`Bad token ${request.headers.authorization}`),
          }
        : undefined,
    );
    expect(error?.message).toContain("Bad token");
    expect(error?.message).not.toContain("eyJ");
  });

  it.each<[string, Partial<PublishInput>, RegExp]>([
    ["title", { title: "a".repeat(256) }, /title of up to 255/],
    ["summary", { excerpt: "a".repeat(301) }, /summary of up to 300/],
    [
      "alt text",
      { media: [{ ...WHOLE_INPUT.media[0], alt: "a".repeat(192) }] },
      /alt text of up to 191/,
    ],
  ])("sends nothing with too long a %s", async (_, more, message) => {
    const { error, requests } = await send(more);
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(message);
    expect(requests.map(({ method }) => method)).toEqual(["GET"]);
  });

  it.each(["draft", "scheduled", undefined])(
    "doesn't claim success or refusal for a post saved as %s",
    async (status) => {
      const posts = [{ ...POST, status }];
      const { error } = await send({}, (request) =>
        isPost(request) ? { status: 201, json: { posts } } : undefined,
      );
      expect(error?.name).toBe("Unclear");
    },
  );

  it.each(["no-colon", "abc:xyz", ""])(
    "says that %j is no Admin API key",
    async (adminKey) => {
      await using server = await startPlatform(reply);
      const auth = { address: server.address, adminKey };
      const error = await errorOf(
        runPublish(ghostPublishAction, auth, { ...WHOLE_INPUT, media: [] }),
      );
      expect(error.name).toBe("PostRefused");
      expect(error.message).toMatch(/Admin API key/);
      expect(server.requests).toHaveLength(0);
    },
  );

  it.each(["members", "paid", undefined])(
    "doesn't claim success or refusal for a post seen by %s",
    async (visibility) => {
      const posts = [{ ...POST, visibility }];
      const { error } = await send({}, (request) =>
        isPost(request) ? { status: 201, json: { posts } } : undefined,
      );
      expect(error?.name).toBe("Unclear");
    },
  );

  it("passes on what Ghost says beside its message", async () => {
    const errors = [{ message: "Validation failed", context: "Bad card" }];
    const { error } = await send({}, (request) =>
      isPost(request) ? { status: 422, json: { errors } } : undefined,
    );
    expect(error?.message).toMatch(/It said: Validation failed Bad card\.$/);
  });

  it("keeps the post to itself when Ghost quotes it there", async () => {
    const context = `Bad: ${WHOLE_INPUT.text}`;
    const errors = [{ message: "Validation failed", context }];
    const { error } = await send({}, (request) =>
      isPost(request) ? { status: 422, json: { errors } } : undefined,
    );
    expect(error?.message).not.toContain("unpublished");
  });

  const MINE = { ...POST, codeinjection_head: markOf("delivery-1") };
  const OTHER = { ...POST, id: "7", codeinjection_head: null };

  /** A site with these posts, the oldest first, that lists them as Ghost does. */
  const siteWith =
    (...all: (typeof MINE | typeof OTHER)[]) =>
    ({ method, path }: Received): Reply | undefined => {
      if (method !== "GET") return undefined;
      const { searchParams: query } = new URL(path, "http://localhost");
      const [, wanted] =
        /^codeinjection_head:~'(.+)'$/.exec(query.get("filter") ?? "") ?? [];
      const posts = all.filter(
        ({ codeinjection_head: head }) => !wanted || head?.includes(wanted),
      );
      if (query.get("order") === "created_at desc") posts.reverse();
      return { json: { posts: posts.slice(0, Number(query.get("limit"))) } };
    };

  it.each([false, true])(
    "sends nothing when the post is there already, repeat %s",
    async (repeat) => {
      const site = siteWith(OTHER, MINE, OTHER);
      const { error, requests } = await send({ repeat }, site);
      expect(error).toBeUndefined();
      expect(requests).toHaveLength(1);
    },
  );

  it("finds the post behind any number of newer ones", async () => {
    const newer = Array.from({ length: 200 }, () => OTHER);
    const site = siteWith(MINE, ...newer);
    const { error, requests } = await send({ repeat: true }, site);
    expect(error).toBeUndefined();
    expect(requests).toHaveLength(1);
  });

  it.each([
    ["a draft", { status: "draft" }],
    ["another article", { url: `${LIVE}another/` }],
  ])("takes the first post when somebody made %s from it", async (_, more) => {
    const copy = { ...MINE, id: "12", ...more };
    const { result } = await send({ repeat: true }, siteWith(MINE, copy));
    expect(result).toEqual({ id: "11", url: LIVE });
  });

  it("posts when no post has the mark", async () => {
    const { error, post } = await send({ repeat: true }, siteWith(OTHER));
    expect(error).toBeUndefined();
    expect(post).toHaveLength(1);
  });

  it.each([false, true])(
    "doesn't know when Ghost ignores what it was asked for, repeat %s",
    async (repeat) => {
      const { error, requests } = await send({ repeat }, ({ method }) =>
        method === "GET" ? { json: { posts: [OTHER] } } : undefined,
      );
      expect(error?.name).toBe("Unclear");
      expect(requests).toHaveLength(1);
    },
  );

  it.each([{ status: "draft" }, { visibility: "paid" }])(
    "makes no second one of a post that isn't public: %o",
    async (more) => {
      const { error, requests } = await send(
        {},
        siteWith({ ...MINE, ...more }),
      );
      expect(error?.name).toBe("Unclear");
      expect(requests).toHaveLength(1);
    },
  );

  it.each<[string, Reply]>([
    ["is refused", { status: 403, json: refusal("No") }],
    ["isn't understood", { status: 400, json: refusal("Bad filter") }],
    ["has too many requests", { status: 429 }],
    ["can't be read", { body: "<p>Hello</p>" }],
  ])("never says refused on a second try whose look %s", async (_, reply) => {
    const { error, requests } = await send({ repeat: true }, (request) =>
      request.path === LOOK ? reply : undefined,
    );
    expect(error?.name).toBe("Unclear");
    expect(requests).toHaveLength(1);
  });
});

/** The same input gives a problem before the review: see `lib/compose`. */
describe("what the module says of it", () => {
  const { title, excerpt, image } = ghost.content;

  it("is what the piece refuses", async () => {
    const long = { title: "a".repeat(256), excerpt: "👋".repeat(301) };
    expect(title?.count(long.title)).toBeGreaterThan(title!.max);
    expect(excerpt?.count(long.excerpt)).toBe(301);
    for (const more of [{ title: long.title }, { excerpt: long.excerpt }]) {
      expect((await send(more)).error?.name).toBe("PostRefused");
    }
    const alt = "👋".repeat(192);
    expect(image.use !== "none" && image.countAlt?.(alt)).toBe(192);
    const media = [{ ...WHOLE_INPUT.media[0], alt }];
    expect((await send({ media })).error?.name).toBe("PostRefused");
  });
});
