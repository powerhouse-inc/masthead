import type { PublishInput } from "../../integrations/types.js";
import { x as xModule } from "../../integrations/x/module.js";
import {
  MP4,
  oauthSignIn,
  PNG,
  type Received,
  redirectHttps,
  type Reply,
  runPublish,
  startPlatform,
  testsOfConnection,
  testsOfPublishing,
  WHOLE_INPUT,
} from "../shared/testing.js";
import { x } from "./index.js";
import { xPublishAction } from "./lib/actions/publish.js";
import { xAuth } from "./lib/auth.js";

const TOKEN = "x-access-4711-geheim";
const SCOPE = "tweet.read tweet.write users.read media offline.access";
const LIVE = "https://x.com/anna_example/status/1346889436626259968";
const ID = "1346889436626259968";

const signIn = oauthSignIn(TOKEN, SCOPE, xAuth.tokenUrl);

const publish = (
  address: string,
  input: PublishInput,
  props: Record<string, unknown> = {},
) => {
  redirectHttps(address);
  return runPublish(xPublishAction, { ...signIn, props }, input);
};

const isPost = ({ method, path }: Received) =>
  method === "POST" && path === "/2/tweets";

const STATUS = "/2/media/upload?command=STATUS&media_id=99";
const waiting = (state: string) => ({
  json: { data: { id: "99", processing_info: { state, check_after_secs: 1 } } },
});

/** X, when all goes well. */
function reply({ method, path }: Received): Reply {
  switch (`${method} ${path}`) {
    case "GET /2/users/me":
      return { json: { data: { id: "7", username: "anna_example" } } };
    case "POST /2/media/upload":
      return { json: { data: { id: "88", media_key: "3_88" } } };
    case "POST /2/media/upload/initialize":
      return { json: { data: { id: "99" } } };
    case "POST /2/media/upload/99/append":
      return { json: { data: { expires_at: 1 } } };
    case "POST /2/media/upload/99/finalize":
      return waiting("pending");
    case `GET ${STATUS}`:
      return waiting("succeeded");
    case "POST /2/media/metadata":
      return { json: { data: { id: "88" } } };
    case "POST /2/tweets":
      return { status: 201, json: { data: { id: ID, text: "…" } } };
    default:
      return { status: 404 };
  }
}

const refusal = (reason: string) => ({
  title: "Forbidden",
  detail: reason,
  type: "about:blank",
});
const image = WHOLE_INPUT.media[0];
const video = {
  ...image,
  kind: "VIDEO" as const,
  mimeType: "video/mp4",
  bytes: MP4.length,
};
const GIF = Buffer.from("GIF89a and the rest of the file");
const gif = { ...image, mimeType: "image/gif", bytes: GIF.length };

/** Publishes to an X with some answers of its own. */
async function send(
  input: Partial<PublishInput>,
  answers: (request: Received) => Reply | undefined = () => undefined,
  props: Record<string, unknown> = {},
) {
  const files: Record<string, Buffer> = {
    "/m/image/png": PNG,
    "/m/image/gif": GIF,
    "/m/video/mp4": MP4,
  };
  await using server = await startPlatform((request) => {
    const body = files[request.path] as Buffer | undefined;
    return body ? { body } : (answers(request) ?? reply(request));
  });
  const media = (input.media ?? []).map((item) => ({
    ...item,
    url: `${server.address}/m/${item.mimeType}`,
  }));
  const done = publish(
    server.address,
    { ...WHOLE_INPUT, ...input, media },
    props,
  );
  const [result] = await Promise.allSettled([done]);
  const requests = server.requests.filter(({ path }) => !path.startsWith("/m"));
  return {
    result: result.status === "fulfilled" ? result.value : undefined,
    error: result.status === "rejected" ? (result.reason as Error) : undefined,
    requests,
    paths: requests.map(({ method, path }) => `${method} ${path}`),
    posts: requests.filter(isPost),
  };
}

const sentJson = ({ body }: Received) =>
  JSON.parse(body.toString()) as Record<string, unknown>;

const formOf = ({ body, headers }: Received) =>
  new Response(new Uint8Array(body), {
    headers: { "content-type": headers["content-type"] ?? "" },
  }).formData();

/** Lets the pauses between two questions about a video pass at once. */
function skipPauses() {
  const { setTimeout: later } = globalThis;
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((
    run: () => void,
    ms: number,
  ) => later(run, ms === 1000 ? 0 : ms)) as typeof setTimeout);
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the X piece", () => {
  it("lists every block", () => {
    expect(Object.keys(x.actions())).toEqual(["publish"]);
    expect(Object.keys(x.triggers())).toEqual([]);
  });

  testsOfPublishing({
    publish,
    isPost,
    reply,
    published: { id: ID, url: LIVE },
    refusal,
    secrets: [TOKEN, signIn.client_secret, signIn.refresh_token],
    loadsMedia: true,
    sendsAlt: true,
    sendsCanonical: "X has no field for the original of a post.",
  });

  it("uploads an image, describes it, then posts once with the key", async () => {
    const { requests, paths } = await send({ media: [image] });
    expect(paths).toEqual([
      "GET /2/users/me",
      "POST /2/media/upload",
      "POST /2/media/metadata",
      "POST /2/tweets",
    ]);
    for (const { headers } of requests) {
      expect(headers["x-original-host"]).toBe("api.x.com");
      expect(headers.authorization).toBe(`Bearer ${TOKEN}`);
    }
    const [, upload, metadata, post] = requests;
    const form = await formOf(upload);
    // X refuses fields it doesn't know.
    expect([...form.keys()].sort()).toEqual(["media", "media_category"]);
    expect(form.get("media_category")).toBe("tweet_image");
    const file = form.get("media") as File;
    expect(Buffer.from(await file.arrayBuffer())).toEqual(PNG);
    expect(sentJson(metadata)).toEqual({
      id: "88",
      metadata: { alt_text: { text: image.alt } },
    });
    expect(post.headers["idempotency-key"]).toBe("delivery-1");
    expect(sentJson(post)).toEqual({
      text: WHOLE_INPUT.text,
      media: { media_ids: ["88"] },
      made_with_ai: true,
    });
  });

  it("posts text only, and says nothing of AI where there is none", async () => {
    const { posts, paths } = await send({});
    expect(paths).toEqual(["GET /2/users/me", "POST /2/tweets"]);
    expect(sentJson(posts[0])).toEqual({ text: WHOLE_INPUT.text });
    const own = await send({ media: [{ ...image, aiGenerated: false }] });
    expect(sentJson(own.posts[0])).not.toHaveProperty("made_with_ai");
  });

  it("sends a GIF as one, so that it moves", async () => {
    const { requests } = await send({ media: [gif] });
    const form = await formOf(requests[1]);
    expect(form.get("media_category")).toBe("tweet_gif");
  });

  it("uploads a video in parts, waits, then posts", async () => {
    skipPauses();
    let asked = 0;
    const { result, requests, paths } = await send(
      { media: [video] },
      ({ path }) => {
        if (path !== STATUS) return undefined;
        asked++;
        return asked < 3 ? waiting("in_progress") : undefined;
      },
    );
    expect(result).toEqual({ id: ID, url: LIVE });
    expect(paths).toEqual([
      "GET /2/users/me",
      "POST /2/media/upload/initialize",
      "POST /2/media/upload/99/append",
      "POST /2/media/upload/99/finalize",
      `GET ${STATUS}`,
      `GET ${STATUS}`,
      `GET ${STATUS}`,
      "POST /2/media/metadata",
      "POST /2/tweets",
    ]);
    expect(sentJson(requests[1])).toEqual({
      media_type: "video/mp4",
      total_bytes: MP4.length,
      media_category: "tweet_video",
    });
    const part = await formOf(requests[2]);
    expect(part.get("segment_index")).toBe("0");
    const file = part.get("media") as File;
    expect(Buffer.from(await file.arrayBuffer())).toEqual(MP4);
  });

  it("posts a video although X doesn't take a description of it", async () => {
    skipPauses();
    const { result } = await send({ media: [video] }, ({ path }) =>
      path === "/2/media/metadata"
        ? { status: 400, json: refusal("Images only") }
        : undefined,
    );
    expect(result?.url).toBe(LIVE);
  });

  it("posts no image without its description", async () => {
    const { error, posts } = await send({ media: [image] }, ({ path }) =>
      path === "/2/media/metadata"
        ? { status: 400, json: refusal("Too long") }
        : undefined,
    );
    expect(error?.name).toBe("PostRefused");
    expect(posts).toEqual([]);
  });

  it("refuses a description that is too long, before anything is uploaded", async () => {
    for (const item of [image, video]) {
      const { error, requests } = await send({
        media: [{ ...item, alt: "a".repeat(1001) }],
      });
      expect(error?.name).toBe("PostRefused");
      expect(error?.message).toMatch(/1001 characters.*1000/);
      expect(requests).toEqual([]);
    }
  });

  it("posts nothing with a video that X can't use, or never finishes", async () => {
    skipPauses();
    const failed = await send({ media: [video] }, ({ path }) =>
      path === STATUS ? waiting("failed") : undefined,
    );
    expect(failed.error?.name).toBe("PostRefused");
    expect(failed.error?.message).toMatch(/can't use.*Nothing was posted/);

    vi.useFakeTimers({ toFake: ["Date"] });
    const slow = await send({ media: [video] }, ({ path }) => {
      if (path !== STATUS) return undefined;
      vi.setSystemTime(Date.now() + 60_000);
      return waiting("in_progress");
    });
    expect(slow.error?.name).toBe("PostRefused");
    expect(slow.error?.message).toMatch(/still processing.*Nothing was posted/);
    expect([...failed.posts, ...slow.posts]).toEqual([]);
  });

  it.each<[string, PublishInput["media"]]>([
    ["a video and an image", [video, image]],
    ["a GIF and an image", [gif, image]],
    ["21 images", Array.from({ length: 21 }, () => image)],
  ])("takes no more than X does: %s", async (_, media) => {
    const { error, requests } = await send({ media });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/one video, one GIF or up to 20 images/);
    expect(requests).toEqual([]);
  });

  it("takes 280 characters, and more only if the connection says so", async () => {
    const text = "a".repeat(281);
    const { error, requests } = await send({ text });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/281 characters.*280.*X Premium/);
    expect(requests).toEqual([]);

    const long = await send({ text }, undefined, { longPosts: "yes" });
    expect(long.result?.url).toBe(LIVE);
    // A link counts as 23, however long it is.
    const link = `${"a".repeat(250)} https://example.com/${"b".repeat(200)}`;
    expect((await send({ text: link })).result?.url).toBe(LIVE);
  });

  it("says that the same text was posted before, and calls it neither", async () => {
    const { result, error, posts } = await send({}, (request) =>
      isPost(request)
        ? {
            status: 403,
            json: refusal(
              "You are not allowed to create a Tweet with duplicate content.",
            ),
          }
        : undefined,
    );
    expect(result).toBeUndefined();
    expect(error?.name).toBe("Unclear");
    expect(error?.message).toMatch(/same text was posted before/);
    expect(posts).toHaveLength(1);
  });

  it.each([
    ["idempotency-conflict", 409],
    ["idempotency-key-mismatch", 422],
    ["idempotency-response-unavailable", 400],
  ])("doesn't say refused after an earlier try: %s", async (type, status) => {
    const json = {
      ...refusal("The key was used"),
      type: `https://api.x.com/2/problems/${type}`,
    };
    const { error } = await send({}, (request) =>
      isPost(request) ? { status, json } : undefined,
    );
    expect(error?.name).toBe("Unclear");
    expect(error?.message).toMatch(/may be online/);
  });

  it.each([
    ["credits-depleted", 402],
    ["spend-cap-reached", 403],
  ])("says clearly that there is no credit left: %s", async (type, status) => {
    const json = {
      title: "No",
      detail: "Top up",
      type: `https://api.x.com/2/problems/${type}`,
    };
    for (const isAt of [
      isPost,
      ({ path }: Received) => path === "/2/users/me",
    ]) {
      const { error } = await send({}, (request) =>
        isAt(request) ? { status, json } : undefined,
      );
      expect(error?.name).toBe("PostRefused");
      expect(error?.message).toMatch(
        /no credit left.*Nothing was posted.*console\.x\.com/,
      );
    }
  });

  it("reads when to try again from X's own header", async () => {
    const reset = String(Math.floor(Date.now() / 1000) + 120);
    const { error } = await send({}, (request) =>
      isPost(request)
        ? { status: 429, headers: { "x-rate-limit-reset": reset } }
        : undefined,
    );
    expect(error?.message).toMatch(/retry after 1(19|20) s$/);
  });

  it("posts without knowing the account's name, and gives no address", async () => {
    for (const answer of [
      { status: 500 },
      "drop",
      { json: { data: { username: "../evil" } } },
    ] satisfies Reply[]) {
      const { result } = await send({}, ({ path }) =>
        path === "/2/users/me" ? answer : undefined,
      );
      expect(result).toEqual({ id: ID, url: null });
    }
  });

  it.each([
    ["/2/users/me", 401, "SignInExpired"],
    ["/2/users/me", 403, "PostRefused"],
    ["/2/media/upload", 429, "RateLimited"],
    ["/2/media/upload", 500, "Unclear"],
  ])("posts nothing when %s answers %s", async (at, status, name) => {
    const { error, posts } = await send({ media: [image] }, ({ path }) =>
      path === at ? { status, json: refusal("No") } : undefined,
    );
    expect(error?.name).toBe(name);
    expect(posts).toEqual([]);
  });

  it("posts nothing when the upload has no id", async () => {
    const { error, posts } = await send({ media: [image] }, ({ path }) =>
      path === "/2/media/upload" ? { json: {} } : undefined,
    );
    expect(error?.name).toBe("Unclear");
    expect(posts).toEqual([]);
  });
});

describe("the X connection", () => {
  const fields = (address: string, scope = SCOPE) => {
    redirectHttps(address);
    return oauthSignIn(TOKEN, scope, xAuth.tokenUrl);
  };

  testsOfConnection({
    auth: xAuth,
    fields,
    isPost,
    reply,
    refusal,
    secrets: [TOKEN, signIn.client_secret, signIn.refresh_token],
    account: () => "@anna_example",
  });

  it("signs in with OAuth 2.0 and PKCE, and with these five scopes", () => {
    expect(xAuth).toMatchObject({
      type: "OAUTH2",
      authUrl: "https://x.com/i/oauth2/authorize",
      tokenUrl: "https://api.x.com/2/oauth2/token",
      pkce: true,
      // The Client Secret goes into a header.
      authorizationMethod: "HEADER",
      scope: [
        "tweet.read",
        "tweet.write",
        "users.read",
        "media",
        "offline.access",
      ],
    });
  });

  it("leads through all that a person must do", () => {
    for (const step of [
      /console\.x\.com/,
      /Web App/,
      /Client Secret/,
      /Read and write/,
      /address that Masthead shows/,
      /credit/,
      /signed in.*right.*account/i,
    ]) {
      expect(xAuth.description).toMatch(step);
    }
    // In words for people who have never seen a developer's page.
    expect(xAuth.description).not.toMatch(/oauthRedirectUri|query/);
  });

  async function check(scope: string, answers?: Reply) {
    await using server = await startPlatform(
      (request) => answers ?? reply(request),
    );
    const auth = fields(server.address, scope);
    return await xAuth.validate?.({ auth } as never);
  }

  it.each([
    "tweet.read users.read media offline.access",
    "tweet.read tweet.write users.read offline.access",
    "tweet.read tweet.write users.read media",
  ])("refuses a sign-in that lacks a permission: %s", async (scope) => {
    const result = await check(scope);
    expect(result).toMatchObject({ valid: false });
    expect((result as { error: string }).error).toMatch(/sign in again/i);
  });

  it("accepts the older name of the permission for media", async () => {
    const result = await check(SCOPE.replace("media", "media.write"));
    expect(result).toEqual({ valid: true });
  });

  it("says so when there is no credit", async () => {
    const result = await check(SCOPE, { status: 402, json: refusal("Empty") });
    expect((result as { error: string }).error).toMatch(/no credit left/);
  });
});

/** The same input gives a problem before the review: see `lib/compose`. */
describe("what the module says of it", () => {
  const { count, maxLength, maxLengthFor } = xModule.content;

  it("has the piece's limit, with and without longer posts", async () => {
    const text = "a".repeat(281);
    expect(count(text)).toBeGreaterThan(maxLength!);
    expect((await send({ text })).error?.name).toBe("PostRefused");
    const longPosts = [{ key: "longPosts", value: "yes" }];
    expect(count(text)).toBeLessThanOrEqual(maxLengthFor!(longPosts)!);
    const long = await send({ text }, undefined, { longPosts: "yes" });
    expect(long.error).toBeUndefined();
  });
});
