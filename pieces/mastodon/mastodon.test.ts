import type { PublishInput } from "../../integrations/types.js";
import {
  errorOf,
  MP4,
  PNG,
  type Received,
  type Reply,
  runPublish,
  startPlatform,
  testsOfConnection,
  testsOfPublishing,
  WHOLE_INPUT,
} from "../shared/testing.js";
import { mastodon } from "./index.js";
import { mastodonPublishAction } from "./lib/actions/publish.js";
import { mastodonAuth } from "./lib/auth.js";

const TOKEN = "masto-4711-geheim";
const LIVE = "https://social.example/@anna/11";

const publish = (address: string, input: PublishInput, more = {}) =>
  runPublish(
    mastodonPublishAction,
    // As people paste them.
    { address: `${address}/@anna`, accessToken: ` ${TOKEN}\n`, ...more },
    input,
  );

const isPost = ({ path }: Received) => path === "/api/v1/statuses";

/** A server on which everything works. */
function reply({ path }: Received): Reply {
  if (path === "/api/v2/media") return { json: { id: "22" } };
  if (path === "/api/v1/statuses") return { json: { id: "11", url: LIVE } };
  return { status: 404 };
}

const VIDEO = {
  ...WHOLE_INPUT.media[0],
  kind: "VIDEO" as const,
  mimeType: "video/mp4",
  bytes: MP4.length,
};

/** Publishes with one file to a server with some answers of its own. */
async function send(
  answers: (request: Received) => Reply | undefined,
  item = WHOLE_INPUT.media[0],
) {
  await using server = await startPlatform((request) => {
    if (request.path === "/m/1") {
      return { body: item.kind === "IMAGE" ? PNG : MP4 };
    }
    return answers(request) ?? reply(request);
  });
  const media = [{ ...item, url: `${server.address}/m/1` }];
  const done = publish(server.address, { ...WHOLE_INPUT, media });
  const [result] = await Promise.allSettled([done]);
  const paths = server.requests.map(({ method, path }) => `${method} ${path}`);
  return {
    result: result.status === "fulfilled" ? result.value : undefined,
    error: result.status === "rejected" ? (result.reason as Error) : undefined,
    paths: paths.filter((path) => path !== "GET /m/1"),
    posts: server.requests.filter(isPost).length,
  };
}

/** Lets the pauses between two questions about a video pass at once. */
function skipPauses() {
  const { setTimeout: later } = globalThis;
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((
    run: () => void,
    ms: number,
  ) => later(run, ms === 2000 ? 0 : ms)) as typeof setTimeout);
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the Mastodon piece", () => {
  it("lists every block", () => {
    expect(Object.keys(mastodon.actions())).toEqual(["publish"]);
    expect(Object.keys(mastodon.triggers())).toEqual([]);
  });

  testsOfPublishing({
    publish,
    isPost,
    reply,
    published: { id: "11", url: LIVE },
    refusal: (reason) => ({ error: reason }),
    secrets: [TOKEN],
    loadsMedia: true,
    sendsAlt: true,
    sendsCanonical: "Mastodon has no field for the original of a post.",
  });

  it("uploads the file with its alt text, then posts", async () => {
    await using server = await startPlatform((request) =>
      request.path === "/m/1" ? { body: PNG } : reply(request),
    );
    const media = [{ ...WHOLE_INPUT.media[0], url: `${server.address}/m/1` }];
    await publish(server.address, { ...WHOLE_INPUT, media });

    const [file, upload, post] = server.requests;
    expect(server.requests).toHaveLength(3);
    // The token goes to Mastodon only.
    expect(file.headers.authorization).toBeUndefined();
    expect(upload).toMatchObject({
      method: "POST",
      path: "/api/v2/media",
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    const form = await new Response(new Uint8Array(upload.body), {
      headers: { "content-type": upload.headers["content-type"] ?? "" },
    }).formData();
    expect(form.get("description")).toBe(WHOLE_INPUT.media[0].alt);
    const sent = form.get("file") as File;
    expect(sent).toMatchObject({ name: "image.png", type: "image/png" });
    expect(Buffer.from(await sent.arrayBuffer())).toEqual(PNG);

    expect(post).toMatchObject({
      method: "POST",
      path: "/api/v1/statuses",
      headers: {
        authorization: `Bearer ${TOKEN}`,
        "idempotency-key": "delivery-1",
        "content-type": "application/json",
      },
    });
    expect(JSON.parse(post.body.toString())).toEqual({
      status: WHOLE_INPUT.text,
      media_ids: ["22"],
      visibility: "public",
    });
  });

  it("posts text only, with the visibility of the connection", async () => {
    await using server = await startPlatform(reply);
    const input = { ...WHOLE_INPUT, media: [] };
    await publish(server.address, input, { visibility: "unlisted" });
    expect(server.requests).toHaveLength(1);
    expect(JSON.parse(server.requests[0].body.toString())).toEqual({
      status: WHOLE_INPUT.text,
      media_ids: [],
      visibility: "unlisted",
    });
  });

  it("waits until a video is processed", async () => {
    let asked = 0;
    skipPauses();
    const { result, paths } = await send(({ path }) => {
      if (path === "/api/v2/media") return { status: 202, json: { id: "22" } };
      if (path !== "/api/v1/media/22") return undefined;
      asked++;
      return { status: asked < 3 ? 206 : 200, json: { id: "22" } };
    }, VIDEO);
    expect(result?.url).toBe(LIVE);
    expect(paths).toEqual([
      "POST /api/v2/media",
      "GET /api/v1/media/22",
      "GET /api/v1/media/22",
      "GET /api/v1/media/22",
      "POST /api/v1/statuses",
    ]);
  });

  it("gives up on a video that is never processed, and posts nothing", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    skipPauses();
    const { error, posts } = await send(({ path }) => {
      if (path === "/api/v2/media") return { status: 202, json: { id: "22" } };
      if (path !== "/api/v1/media/22") return undefined;
      vi.setSystemTime(Date.now() + 60_000);
      return { status: 206, json: { id: "22" } };
    }, VIDEO);
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/still processing.*Nothing was posted/);
    expect(posts).toBe(0);
  });

  it.each([
    ["/api/v2/media", 401, "SignInExpired"],
    ["/api/v2/media", 413, "PostRefused"],
    ["/api/v2/media", 422, "PostRefused"],
    ["/api/v2/media", 429, "RateLimited"],
    ["/api/v2/media", 500, "Unclear"],
    ["/api/v1/media/22", 422, "PostRefused"],
  ])("posts nothing when %s answers %s", async (at, status, name) => {
    const { error, posts } = await send(({ path }) => {
      if (path === at) return { status, json: { error: "No" } };
      if (path === "/api/v2/media") return { status: 202, json: { id: "22" } };
      return undefined;
    });
    expect(error?.name).toBe(name);
    expect(posts).toBe(0);
  });

  it("posts nothing when the upload has no id", async () => {
    const { error, posts } = await send(({ path }) =>
      path === "/api/v2/media" ? { json: {} } : undefined,
    );
    expect(error?.message).toMatch(/upload/);
    expect(posts).toBe(0);
  });

  // It saves the post first, and its tags after that.
  it("doesn't call a duplicate record refused", async () => {
    const { error, posts } = await send((request) =>
      isPost(request)
        ? { status: 422, json: { error: "Duplicate record" } }
        : undefined,
    );
    expect(error?.name).toBe("Unclear");
    expect(error?.message).toMatch(/may be online/);
    expect(posts).toBe(1);
  });

  it("reads when to try again from Mastodon's own header", async () => {
    const reset = new Date(Date.now() + 120_000).toISOString();
    const { error } = await send((request) =>
      isPost(request)
        ? { status: 429, headers: { "x-ratelimit-reset": reset } }
        : undefined,
    );
    expect(error?.message).toMatch(/retry after 1(19|20) s$/);
  });

  it("doesn't know when the post's answer has no id", async () => {
    const { error, posts } = await send((request) =>
      isPost(request) ? { body: "<p>Thanks</p>" } : undefined,
    );
    expect(error?.name).toBe("Unclear");
    expect(error?.message).toMatch(/took the post/);
    expect(posts).toBe(1);
  });
});

describe("the Mastodon connection", () => {
  const INSTANCE = {
    domain: "social.example",
    configuration: { statuses: { max_characters: 500 } },
  };
  const SCOPES = ["profile", "write:statuses", "write:media"];

  testsOfConnection({
    auth: mastodonAuth,
    fields: (address) => ({ address, accessToken: TOKEN }),
    isPost,
    reply: ({ path }) => {
      if (path === "/api/v2/instance") return { json: INSTANCE };
      return { json: { username: "anna", scopes: SCOPES } };
    },
    refusal: (reason) => ({ error: reason }),
    secrets: [TOKEN],
    account: () => "@anna@social.example",
  });

  /** Checks a connection to a server with these answers. */
  async function check(answers: {
    instance?: Reply;
    account?: Reply;
    app?: Reply;
  }) {
    await using server = await startPlatform(({ path }) => {
      if (path === "/api/v2/instance") {
        return answers.instance ?? { json: INSTANCE };
      }
      if (path === "/api/v1/accounts/verify_credentials") {
        return answers.account ?? { json: { username: "anna" } };
      }
      if (path === "/api/v1/apps/verify_credentials") {
        return answers.app ?? { json: { scopes: SCOPES } };
      }
      return { status: 500 };
    });
    const auth = { address: server.address, accessToken: TOKEN };
    const result = await mastodonAuth.validate?.({ auth } as never);
    const name = await mastodonAuth.getConnectionIdentifier?.({
      auth,
    } as never);
    expect(server.requests.every(({ method }) => method === "GET")).toBe(true);
    expect(JSON.stringify(result)).not.toContain(TOKEN);
    return { result, name };
  }

  it("passes, and has the account's name", async () => {
    await expect(check({})).resolves.toEqual({
      result: { valid: true },
      name: "@anna@social.example",
    });
  });

  it("passes on older servers, which don't tell the scopes", async () => {
    for (const app of [{ json: { name: "Masthead" } }, { status: 403 }]) {
      expect((await check({ app })).result).toEqual({ valid: true });
    }
    const app = { json: { scopes: ["read", "write"] } };
    expect((await check({ app })).result).toEqual({ valid: true });
  });

  it.each<[string, Parameters<typeof check>[0], RegExp]>([
    [
      "an address that is no Mastodon server",
      { instance: { body: "<html></html>" } },
      /isn't a Mastodon server/,
    ],
    [
      "an address without that page",
      { instance: { status: 404 } },
      /isn't a Mastodon server/,
    ],
    [
      "a server that takes less than Masthead plans with",
      {
        instance: {
          json: { configuration: { statuses: { max_characters: 200 } } },
        },
      },
      /only 200 characters/,
    ],
    [
      "a wrong token",
      { account: { status: 401, json: { error: `${TOKEN} is invalid` } } },
      /doesn't accept this sign-in/,
    ],
    [
      "a blocked account",
      {
        account: {
          status: 403,
          json: { error: "Your login is currently disabled" },
        },
      },
      /Your login is currently disabled/,
    ],
    [
      "a token without the right to post",
      { app: { json: { scopes: ["profile"] } } },
      /write:statuses and write:media/,
    ],
  ])("refuses %s, and says what to do", async (_, answers, message) => {
    const { result } = await check(answers);
    expect(result).toMatchObject({ valid: false });
    expect((result as { error: string }).error).toMatch(message);
  });

  it("refuses to post to an address that isn't one", async () => {
    const error = await errorOf(publish("http://social.example", WHOLE_INPUT));
    expect(error.name).toBe("PostRefused");
    expect(error.message).toMatch(/https:\/\//);
  });
});
