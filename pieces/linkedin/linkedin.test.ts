import type { PublishInput } from "../../integrations/types.js";
import { linkedin as linkedinModule } from "../../integrations/linkedin/module.js";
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
import { linkedin } from "./index.js";
import { linkedinPublishAction } from "./lib/actions/publish.js";
import { linkedinAuth } from "./lib/auth.js";

const TOKEN = "AQXabc-4711-geheim";
const SCOPE = "openid,profile,w_member_social";
const ID = "urn:li:share:6844785523593134080";
const LIVE = `https://www.linkedin.com/feed/update/${ID}/`;
const signIn = oauthSignIn(TOKEN, SCOPE, linkedinAuth.tokenUrl);

const publish = (address: string, input: PublishInput) => {
  redirectHttps(address);
  return runPublish(linkedinPublishAction, signIn, input);
};

const isPost = ({ method, path }: Received) =>
  method === "POST" && path === "/rest/posts";

const VIDEO_URN = "urn:li:video:C5505AQH";
const VIDEO_PATH = `/rest/videos/${encodeURIComponent(VIDEO_URN)}`;

/** LinkedIn, when all goes well. */
function reply({ method, path }: Received): Reply {
  switch (`${method} ${path}`) {
    case "GET /v2/userinfo":
      return { json: { sub: "782bbtaQ", name: "Anna Example" } };
    case "POST /rest/images?action=initializeUpload":
      return {
        json: {
          value: {
            uploadUrl: "https://www.linkedin.com/dms-uploads/image/0?ut=1",
            image: "urn:li:image:C4E10AQ",
          },
        },
      };
    case "PUT /dms-uploads/image/0?ut=1":
      return { status: 201 };
    case "POST /rest/videos?action=initializeUpload":
      return {
        json: {
          value: {
            video: VIDEO_URN,
            uploadToken: "upload-1",
            uploadInstructions: [
              {
                uploadUrl: "https://www.linkedin.com/dms-uploads/video/a",
                firstByte: 0,
                lastByte: 9,
              },
              {
                uploadUrl: "https://www.linkedin.com/dms-uploads/video/b",
                firstByte: 10,
                lastByte: MP4.length - 1,
              },
            ],
          },
        },
      };
    case "PUT /dms-uploads/video/a":
      return { headers: { etag: '"part-a"' } };
    case "PUT /dms-uploads/video/b":
      return { headers: { etag: "/ambry/part-b.bin" } };
    case "POST /rest/videos?action=finalizeUpload":
      return {};
    case `GET ${VIDEO_PATH}`:
      return { json: { id: VIDEO_URN, status: "AVAILABLE" } };
    case "POST /rest/posts":
      return { status: 201, headers: { "x-restli-id": ID } };
    default:
      return { status: 404 };
  }
}

const refusal = (reason: string) => ({ message: reason, status: 400 });
const image = WHOLE_INPUT.media[0];
const video = {
  ...image,
  kind: "VIDEO" as const,
  mimeType: "video/mp4",
  bytes: MP4.length,
};

/** Publishes to LinkedIn with some answers of its own. */
async function send(
  input: Partial<PublishInput>,
  answers: (request: Received) => Reply | undefined = () => undefined,
) {
  await using server = await startPlatform((request) => {
    if (request.path === "/m/IMAGE") return { body: PNG };
    if (request.path === "/m/VIDEO") return { body: MP4 };
    return answers(request) ?? reply(request);
  });
  const media = (input.media ?? []).map((item) => ({
    ...item,
    url: `${server.address}/m/${item.kind}`,
  }));
  const done = publish(server.address, { ...WHOLE_INPUT, ...input, media });
  const [result] = await Promise.allSettled([done]);
  const requests = server.requests.filter(({ path }) => !path.startsWith("/m"));
  const posts = requests.filter(isPost);
  return {
    result: result.status === "fulfilled" ? result.value : undefined,
    error: result.status === "rejected" ? (result.reason as Error) : undefined,
    requests,
    paths: requests.map(({ method, path }) => `${method} ${path}`),
    posts: posts.length,
    post: posts[0] && (JSON.parse(posts[0].body.toString()) as PostBody),
  };
}

interface PostBody {
  commentary: string;
  content?: unknown;
}

/**
 * Reads LinkedIn's "little text" by the grammar on
 * https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format
 * and fails where a reserved character isn't escaped.
 */
function readLittleText(written: string): string {
  const hashtags = written.replace(
    /(?<!\\)\{hashtag\|\\#\|((?:\\_|[\p{L}\p{M}\p{N}])+)\}/gu,
    "\\#$1",
  );
  return hashtags.replace(
    /\\(.)|([|{}@[\]()<>#*_~\\])/gsu,
    (_, escaped, bare) => {
      if (bare !== undefined) throw new Error(`Not escaped: ${bare}`);
      return escaped as string;
    },
  );
}

/** Lets the pauses between two questions about a video pass at once. */
function skipPauses() {
  const { setTimeout: later } = globalThis;
  vi.spyOn(globalThis, "setTimeout").mockImplementation(((
    run: () => void,
    ms: number,
  ) => later(run, ms === 3000 ? 0 : ms)) as typeof setTimeout);
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the LinkedIn piece", () => {
  it("lists every block", () => {
    expect(Object.keys(linkedin.actions())).toEqual(["publish"]);
    expect(Object.keys(linkedin.triggers())).toEqual([]);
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
    sendsCanonical: "LinkedIn has no field for the original of a post.",
  });

  it("posts a teaser with a card for its link, in one pinned version", async () => {
    const { requests, paths, post } = await send({
      role: "TEASER",
      text: "Read it",
      media: [image],
    });
    expect(paths).toEqual([
      "GET /v2/userinfo",
      "POST /rest/images?action=initializeUpload",
      "PUT /dms-uploads/image/0?ut=1",
      "POST /rest/posts",
    ]);
    for (const { path, headers } of requests) {
      expect(headers.authorization).toBe(`Bearer ${TOKEN}`);
      const isOurs = path.startsWith("/rest/");
      expect(headers["linkedin-version"]).toBe(isOurs ? "202611" : undefined);
      expect(headers["x-original-host"]).toBe(
        path.startsWith("/dms") ? "www.linkedin.com" : "api.linkedin.com",
      );
    }
    expect(requests[3].headers["x-restli-protocol-version"]).toBe("2.0.0");
    expect(JSON.parse(requests[1].body.toString())).toEqual({
      initializeUploadRequest: { owner: "urn:li:person:782bbtaQ" },
    });
    expect(requests[2].body).toEqual(PNG);
    expect(post).toEqual({
      author: "urn:li:person:782bbtaQ",
      commentary: "Read it",
      visibility: "PUBLIC",
      distribution: {
        feedDistribution: "MAIN_FEED",
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      content: {
        article: {
          source: WHOLE_INPUT.link,
          title: WHOLE_INPUT.title,
          description: WHOLE_INPUT.excerpt,
          thumbnail: "urn:li:image:C4E10AQ",
          thumbnailAltText: image.alt,
        },
      },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
    });
  });

  it("keeps a link's title and description within LinkedIn's limits", async () => {
    const { post } = await send({
      title: "word ".repeat(100),
      excerpt: "word ".repeat(1000),
    });
    const { article } = post.content as {
      article: { title: string; description: string };
    };
    expect(article.title.length).toBeLessThan(400);
    expect(article.description.length).toBeLessThan(4086);
  });

  it("names a link by its host where the title is only a longer link", async () => {
    const title = `https://example.com/${"x".repeat(400)}`;
    const { post } = await send({ title });
    expect(post?.content).toMatchObject({
      article: { title: "example.com" },
    });
  });

  it("names a link without a title by its host", async () => {
    const { post } = await send({ title: "", excerpt: "" });
    expect(post.content).toEqual({
      article: { source: WHOLE_INPUT.link, title: "example.com" },
    });
  });

  it("posts text only, an image, or several, each with its alt text", async () => {
    const alone = { link: undefined };
    expect((await send(alone)).post).not.toHaveProperty("content");
    const one = await send({ ...alone, media: [image] });
    expect(one.post.content).toEqual({
      media: { id: "urn:li:image:C4E10AQ", altText: image.alt },
    });
    const two = await send({ media: [image, { ...image, alt: "Another" }] });
    expect(two.post.content).toEqual({
      multiImage: {
        images: [
          { id: "urn:li:image:C4E10AQ", altText: image.alt },
          { id: "urn:li:image:C4E10AQ", altText: "Another" },
        ],
      },
    });
  });

  it("uploads a video in the parts LinkedIn asks for, waits, then posts", async () => {
    skipPauses();
    let asked = 0;
    const { result, requests, paths, post } = await send(
      { media: [video] },
      ({ path }) => {
        if (path !== VIDEO_PATH) return undefined;
        asked++;
        return asked < 3 ? { json: { status: "PROCESSING" } } : undefined;
      },
    );
    expect(result?.url).toBe(LIVE);
    expect(paths).toEqual([
      "GET /v2/userinfo",
      "POST /rest/videos?action=initializeUpload",
      "PUT /dms-uploads/video/a",
      "PUT /dms-uploads/video/b",
      "POST /rest/videos?action=finalizeUpload",
      `GET ${VIDEO_PATH}`,
      `GET ${VIDEO_PATH}`,
      `GET ${VIDEO_PATH}`,
      "POST /rest/posts",
    ]);
    expect(Buffer.concat([requests[2].body, requests[3].body])).toEqual(MP4);
    // These addresses are signed, and don't take the token.
    expect(requests[2].headers.authorization).toBeUndefined();
    expect(JSON.parse(requests[4].body.toString())).toEqual({
      finalizeUploadRequest: {
        video: VIDEO_URN,
        uploadToken: "upload-1",
        uploadedPartIds: ["part-a", "/ambry/part-b.bin"],
      },
    });
    expect(post.content).toEqual({
      media: { id: VIDEO_URN, altText: video.alt },
    });
  });

  // LinkedIn's page for images says that this scope can only write.
  it("asks for a look when it may not see what becomes of a video", async () => {
    const { result, error, posts } = await send(
      { media: [video] },
      ({ path }) =>
        path === VIDEO_PATH ? { status: 403, json: refusal("No") } : undefined,
    );
    expect(result).toBeUndefined();
    expect(error?.name).toBe("Unclear");
    expect(error?.message).toBe(
      `LinkedIn took the post and is still processing the video. Masthead can't see whether that works. Look at ${LIVE} in a few minutes.`,
    );
    expect(posts).toBe(1);
  });

  it.each<[Reply, string]>([
    [{ status: 401 }, "SignInExpired"],
    [{ status: 404 }, "PostRefused"],
    [{ status: 429 }, "RateLimited"],
    [{ status: 500 }, "Unclear"],
    ["drop", "NoAnswer"],
  ])(
    "posts nothing when asking about the video ends with %o",
    async (answer, name) => {
      const { error, posts } = await send({ media: [video] }, ({ path }) =>
        path === VIDEO_PATH ? answer : undefined,
      );
      expect(error?.name).toBe(name);
      expect(posts).toBe(0);
    },
  );

  it("posts nothing with a video that LinkedIn can't use, or never finishes", async () => {
    const failed = await send({ media: [video] }, ({ path }) =>
      path === VIDEO_PATH
        ? { json: { status: "PROCESSING_FAILED" } }
        : undefined,
    );
    expect(failed.error?.name).toBe("PostRefused");
    expect(failed.error?.message).toMatch(/can't use.*Nothing was posted/);

    vi.useFakeTimers({ toFake: ["Date"] });
    skipPauses();
    const slow = await send({ media: [video] }, ({ path }) => {
      if (path !== VIDEO_PATH) return undefined;
      vi.setSystemTime(Date.now() + 60_000);
      return { json: { status: "PROCESSING" } };
    });
    expect(slow.error?.name).toBe("PostRefused");
    expect(slow.error?.message).toMatch(/still processing.*Nothing was posted/);
    expect(failed.posts + slow.posts).toBe(0);
  });

  it.each<[string, PublishInput["media"]]>([
    ["a video and an image", [video, image]],
    ["21 images", Array.from({ length: 21 }, () => image)],
  ])("takes no more than LinkedIn does: %s", async (_, media) => {
    const { error, requests } = await send({ media });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/one video or up to 20 images/);
    expect(requests).toEqual([]);
  });

  it.each([
    ["/v2/userinfo", 401, "SignInExpired"],
    ["/rest/images?action=initializeUpload", 429, "RateLimited"],
    ["/dms-uploads/image/0?ut=1", 400, "PostRefused"],
    ["/dms-uploads/image/0?ut=1", 500, "Unclear"],
  ])("posts nothing when %s answers %s", async (at, status, name) => {
    const { error, posts } = await send({ media: [image] }, ({ path }) =>
      path === at ? { status, json: refusal("No") } : undefined,
    );
    expect(error?.name).toBe(name);
    expect(posts).toBe(0);
  });

  it.each(["/v2/userinfo", "/rest/images?action=initializeUpload"])(
    "posts nothing when the answer of %s can't be read",
    async (at) => {
      const { error, posts } = await send({ media: [image] }, ({ path }) =>
        path === at ? { json: {} } : undefined,
      );
      expect(error?.name).toBe("Unclear");
      expect(posts).toBe(0);
    },
  );

  it("sends every special character so that it arrives as typed", async () => {
    const text =
      "All: \\ | { } @ [ ] ( ) < > # * _ ~ and \\* {hashtag|\\#|no}\n" +
      "#harbour #build_in_public, #Grüße! C# #1 a#b @[Anna](urn:li:person:1)\n" +
      "https://example.com/a_(b)?c=~d#e_f 👋🏽 100% & “so”";
    const { post } = await send({ text });
    expect(readLittleText(post.commentary)).toBe(text);
    // Hashtags can be clicked; a mention would notify somebody.
    expect(post.commentary.match(/(?<!\\)\{hashtag\|/g)).toHaveLength(3);
    expect(post.commentary).toContain("{hashtag|\\#|build\\_in\\_public}");
    expect(post.commentary).not.toMatch(/(?<!\\)@/);
  });

  it("makes no hashtag inside an address, and keeps marks in one", async () => {
    const text =
      "https://example.com/?q=#tag https://example.com/a,#b_c #नमस्ते #Cafe\u0301 (#so)";
    const { post } = await send({ text });
    expect(readLittleText(post.commentary)).toBe(text);
    expect(post.commentary.match(/(?<!\\)\{hashtag\|\\#\|[^}]*\}/g)).toEqual([
      "{hashtag|\\#|नमस्ते}",
      "{hashtag|\\#|Cafe\u0301}",
      "{hashtag|\\#|so}",
    ]);
  });

  it("refuses a description that is too long, before anything is sent", async () => {
    const { error, requests } = await send({
      media: [{ ...image, alt: "a".repeat(4086) }],
    });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/4086 characters.*4085/);
    expect(requests).toEqual([]);
  });

  // https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/ugc-post-api
  it("doesn't call a duplicate refused, because the first one is online", async () => {
    const { error, posts } = await send({}, (request) =>
      isPost(request)
        ? { status: 422, json: refusal(`Content is a duplicate of ${ID}`) }
        : undefined,
    );
    expect(error?.name).toBe("Unclear");
    expect(error?.message).toMatch(/may be online.*duplicate of urn:li:share/);
    expect(posts).toBe(1);
  });

  it("says so when LinkedIn has switched the pinned version off", async () => {
    const { error } = await send({}, (request) =>
      isPost(request)
        ? { status: 426, json: { code: "NONEXISTENT_VERSION" } }
        : undefined,
    );
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/202611.*Update Masthead/);
  });

  it.each([{}, { "x-restli-id": "hello" }])(
    "doesn't know when the answer has no usable id: %o",
    async (headers) => {
      const { error, posts } = await send({}, (request) =>
        isPost(request)
          ? { status: 201, headers: headers as Record<string, string> }
          : undefined,
      );
      expect(error?.name).toBe("Unclear");
      expect(error?.message).toMatch(/took the post/);
      expect(posts).toBe(1);
    },
  );
});

describe("the LinkedIn connection", () => {
  const fields = (address: string, scope = SCOPE) => {
    redirectHttps(address);
    return oauthSignIn(TOKEN, scope, linkedinAuth.tokenUrl);
  };

  testsOfConnection({
    auth: linkedinAuth,
    fields,
    isPost,
    reply,
    refusal,
    secrets: [TOKEN, signIn.client_secret, signIn.refresh_token],
    account: () => "Anna Example (782bbtaQ)",
  });

  it("asks for the smallest scopes, through the engine", () => {
    expect(linkedinAuth).toMatchObject({
      type: "OAUTH2",
      authUrl: "https://www.linkedin.com/oauth/v2/authorization",
      tokenUrl: "https://www.linkedin.com/oauth/v2/accessToken",
      scope: ["openid", "profile", "w_member_social"],
    });
    // In words for people who have never seen a developer's page.
    expect(linkedinAuth.description).toMatch(/address that Masthead shows/);
    expect(linkedinAuth.description).not.toMatch(/oauthRedirectUri|query/);
  });

  it("refuses a sign-in that may not post", async () => {
    await using server = await startPlatform(reply);
    const auth = fields(server.address, "openid,profile");
    const result = await linkedinAuth.validate?.({ auth } as never);
    expect(result).toMatchObject({ valid: false });
    expect((result as { error: string }).error).toMatch(/Share on LinkedIn/);
  });
});

/** The same input gives a problem before the review: see `lib/compose`. */
describe("what the module says of it", () => {
  const { title, excerpt } = linkedinModule.content;

  it("is what the piece shortens on a link's card", async () => {
    const long = { title: "a".repeat(400), excerpt: "b".repeat(4086) };
    expect(title!.count(long.title)).toBeGreaterThan(title!.max);
    expect(excerpt!.count(long.excerpt)).toBeGreaterThan(excerpt!.max);
    const { post } = await send({ ...long, role: "TEASER" });
    const { article } = post.content as {
      article: { title: string; description: string };
    };
    expect(article.title).not.toBe(long.title);
    expect(article.title.length).toBeLessThanOrEqual(title!.max);
    expect(article.description).not.toBe(long.excerpt);
  });

  it("shortens a title and summary whose link alone is too long", async () => {
    const link = (length: number) =>
      `https://example.com/${"x".repeat(length)}`;
    const { error, post } = await send({
      role: "TEASER",
      title: `Read more: ${link(400)}`,
      excerpt: `Read more: ${link(4086)}`,
    });
    expect(error).toBeUndefined();
    expect(post.content).toMatchObject({
      article: { title: "Read more…", description: "Read more…" },
    });
  });
});
