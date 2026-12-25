import type { PublishInput } from "../../integrations/types.js";
import { bluesky as blueskyModule } from "../../integrations/bluesky/module.js";
import {
  errorOf,
  MP4,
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
import { bluesky } from "./index.js";
import { blueskyPublishAction } from "./lib/actions/publish.js";
import { blueskyAuth } from "./lib/auth.js";
import { recordKey } from "./lib/record.js";

const PASSWORD = "abcd-efgh-ijkl-mnop";
const DID = "did:plc:anna";
const HANDLE = "anna.bsky.social";
const RKEY = recordKey("delivery-1");
const URI = `at://${DID}/app.bsky.feed.post/${RKEY}`;
const LIVE = `https://bsky.app/profile/${HANDLE}/post/${RKEY}`;

const fields = (service?: string) => ({
  handle: ` @${HANDLE} `,
  appPassword: ` ${PASSWORD}\n`,
  ...(service === undefined ? {} : { service }),
});

const publish = (address: string, input: PublishInput, more = {}) =>
  runPublish(blueskyPublishAction, { ...fields(address), ...more }, input);

const route = ({ path }: Received) => path.split("?")[0].replace("/xrpc/", "");

const isPost = (request: Received) =>
  route(request) === "com.atproto.repo.createRecord";

const BLOB = { $type: "blob", ref: { $link: "bafk" }, mimeType: "x", size: 1 };

/** A server on which everything works, and nothing is posted yet. */
function reply(request: Received): Reply {
  switch (route(request)) {
    case "com.atproto.identity.resolveHandle":
      return { json: { did: DID } };
    case `/${DID}`:
      return {
        json: {
          id: DID,
          alsoKnownAs: [`at://${HANDLE}`],
          service: [
            { id: "#atproto_pds", serviceEndpoint: "https://pds.example" },
          ],
        },
      };
    case "com.atproto.server.createSession":
      return {
        json: { did: DID, handle: HANDLE, accessJwt: "jwt", active: true },
      };
    case "com.atproto.repo.getRecord":
      return { status: 400, json: { error: "RecordNotFound" } };
    case "com.atproto.repo.uploadBlob":
      return { json: { blob: BLOB } };
    case "com.atproto.server.getServiceAuth":
      return { json: { token: "service-token" } };
    case "app.bsky.video.uploadVideo":
      return { json: { jobId: "job-1", state: "JOB_STATE_CREATED" } };
    case "app.bsky.video.getJobStatus":
      return {
        json: {
          jobStatus: { state: "JOB_STATE_COMPLETED", blob: BLOB },
        },
      };
    case "com.atproto.repo.createRecord":
      return { json: { uri: URI, cid: "bafy" } };
    default:
      return { status: 404 };
  }
}

const image = WHOLE_INPUT.media[0];
const VIDEO = {
  ...image,
  kind: "VIDEO" as const,
  mimeType: "video/mp4",
  bytes: MP4.length,
};

/** Publishes to a server with some answers of its own. */
async function send(
  input: Partial<PublishInput>,
  answers: (request: Received) => Reply | undefined = () => undefined,
  more = {},
) {
  await using server = await startPlatform((request) => {
    if (request.path === "/m/1") {
      return { body: input.media?.[0]?.kind === "VIDEO" ? MP4 : PNG };
    }
    return answers(request) ?? reply(request);
  });
  const media = (input.media ?? []).map((item) => ({
    ...item,
    url: `${server.address}/m/1`,
  }));
  const done = publish(
    server.address,
    { ...WHOLE_INPUT, ...input, media },
    more,
  );
  const [result] = await Promise.allSettled([done]);
  const requests = server.requests.filter(({ path }) => path !== "/m/1");
  const posted = requests.find(isPost);
  return {
    result: result.status === "fulfilled" ? result.value : undefined,
    error: result.status === "rejected" ? (result.reason as Error) : undefined,
    requests,
    routes: requests.map(route),
    record: posted
      ? (
          JSON.parse(posted.body.toString()) as {
            rkey: string;
            record: Record<string, unknown>;
          }
        ).record
      : undefined,
    body: posted
      ? (JSON.parse(posted.body.toString()) as Record<string, unknown>)
      : undefined,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the Bluesky piece", () => {
  it("lists every block", () => {
    expect(Object.keys(bluesky.actions())).toEqual(["publish"]);
    expect(Object.keys(bluesky.triggers())).toEqual([]);
  });

  const shared = {
    isPost,
    reply,
    published: { id: URI, url: LIVE },
    refusal: (reason: string) => ({ error: "InvalidRequest", message: reason }),
    secrets: [PASSWORD],
    loadsMedia: true,
    // Signing in, and asking for the record.
    lookUps: 2,
    sendsCanonical: "Bluesky has no field for the original of a post.",
  };

  // A post of its own shows its images, with their alt text.
  testsOfPublishing({
    ...shared,
    publish: (address, input) =>
      publish(address, { ...input, role: "POST", link: undefined }),
    sendsAlt: true,
  });

  describe("as a teaser or copy, with a link card", () => {
    testsOfPublishing({
      ...shared,
      publish,
      sendsAlt: "The thumbnail of a link card has no field for alt text.",
    });
  });

  it("shows the images of a post of its own, although it has a link", async () => {
    const { record } = await send({ role: "POST", media: [image] });
    expect(record?.embed).toEqual({
      $type: "app.bsky.embed.images",
      images: [{ alt: image.alt, image: BLOB }],
    });
  });

  it.each(["TEASER", "COPY"] as const)("gives a %s the card", async (role) => {
    const { record } = await send({ role, media: [image] });
    expect(record?.embed).toMatchObject({ $type: "app.bsky.embed.external" });
  });

  it("makes the same record key from the same delivery id", () => {
    expect(RKEY).toMatch(/^[234567abcdefghij][234567a-z]{12}$/);
    expect(recordKey("delivery-1")).toBe(RKEY);
    expect(recordKey("delivery-2")).not.toBe(RKEY);
  });

  it("chooses the record key, and posts the text as it is", async () => {
    const { body, record } = await send({ media: [], link: undefined });
    expect(body).toMatchObject({
      repo: DID,
      collection: "app.bsky.feed.post",
      rkey: RKEY,
    });
    expect(record).toMatchObject({
      $type: "app.bsky.feed.post",
      text: WHOLE_INPUT.text,
      tags: ["harbour", "sunrise"],
    });
    expect(record?.createdAt).toMatch(/^\d{4}-\d\d-\d\dT.+Z$/);
    expect(record).not.toHaveProperty("embed");
    expect(record).not.toHaveProperty("langs");
  });

  it("returns the post that is there already, and posts nothing", async () => {
    const { result, routes } = await send({ media: [] }, (request) =>
      route(request) === "com.atproto.repo.getRecord"
        ? { json: { uri: URI, value: {} } }
        : undefined,
    );
    expect(result).toEqual({ id: URI, url: LIVE });
    expect(routes).toEqual([
      "com.atproto.server.createSession",
      "com.atproto.repo.getRecord",
    ]);
  });

  it("doesn't claim a refusal when the record key is taken", async () => {
    const { error } = await send({ media: [] }, (request) =>
      isPost(request)
        ? {
            status: 400,
            json: { message: "There is already a value at key: x" },
          }
        : undefined,
    );
    expect(error?.name).toBe("Unclear");
  });

  it("posts nothing if it can't tell whether the post is there", async () => {
    const { error, routes } = await send({ media: [] }, (request) =>
      route(request) === "com.atproto.repo.getRecord"
        ? { status: 500 }
        : undefined,
    );
    expect(error).toBeDefined();
    expect(routes).not.toContain("com.atproto.repo.createRecord");
  });

  it("marks links and hashtags by their bytes", async () => {
    const text = "Grüße 👋 https://example.com/a. #Häfen, #1 #two";
    const { record } = await send({
      text,
      media: [],
      link: undefined,
      tags: [],
    });
    const bytes = Buffer.from(text);
    const facets = record?.facets as {
      index: { byteStart: number; byteEnd: number };
      features: unknown[];
    }[];
    const marked = facets.map(({ index, features }) => [
      bytes.subarray(index.byteStart, index.byteEnd).toString(),
      features[0],
    ]);
    expect(marked).toEqual([
      [
        "https://example.com/a",
        {
          $type: "app.bsky.richtext.facet#link",
          uri: "https://example.com/a",
        },
      ],
      ["#Häfen", { $type: "app.bsky.richtext.facet#tag", tag: "Häfen" }],
      ["#two", { $type: "app.bsky.richtext.facet#tag", tag: "two" }],
    ]);
    expect(record).not.toHaveProperty("tags");
  });

  it.each([
    ["an address without a host", "See https://?q=1 and https://#top"],
    ["a hashtag of the keycap emoji", "Press #️⃣ now"],
  ])("marks nothing in %s", async (_, text) => {
    const { record } = await send({
      text,
      media: [],
      link: undefined,
      tags: [],
    });
    expect(record).not.toHaveProperty("facets");
  });

  it("marks a link after a # only as a link", async () => {
    const { record } = await send({
      text: "#https://example.com/a",
      media: [],
      link: undefined,
      tags: [],
    });
    expect(record?.["facets"]).toEqual([
      {
        index: { byteStart: 1, byteEnd: 22 },
        features: [
          {
            $type: "app.bsky.richtext.facet#link",
            uri: "https://example.com/a",
          },
        ],
      },
    ]);
  });

  it("makes a card of the link, with the cover as thumbnail", async () => {
    const { record, routes } = await send({ media: [image] });
    expect(routes).toContain("com.atproto.repo.uploadBlob");
    expect(record?.embed).toEqual({
      $type: "app.bsky.embed.external",
      external: {
        uri: WHOLE_INPUT.link,
        title: WHOLE_INPUT.title,
        description: WHOLE_INPUT.excerpt,
        thumb: BLOB,
      },
    });
  });

  it("makes the card without a thumbnail if the image is too large for it", async () => {
    const bytes = Buffer.concat([PNG, Buffer.alloc(1_000_000)]);
    await using server = await startPlatform((request) =>
      request.path === "/m/1" ? { body: bytes } : reply(request),
    );
    const url = `${server.address}/m/1`;
    const media = [{ ...image, url, bytes: bytes.length }];
    await publish(server.address, { ...WHOLE_INPUT, media });
    const requests = server.requests.map(route);
    expect(requests).not.toContain("com.atproto.repo.uploadBlob");
    const post = server.requests.find(isPost) as Received;
    expect(JSON.parse(post.body.toString())).toMatchObject({
      record: { embed: { $type: "app.bsky.embed.external" } },
    });
    expect(post.body.toString()).not.toContain("thumb");
  });

  it("says the shape of an image", async () => {
    const sized = { ...image, width: 800, height: 1000 };
    const { record } = await send({ role: "POST", media: [sized] });
    expect(record?.["embed"]).toMatchObject({
      images: [{ aspectRatio: { width: 800, height: 1000 } }],
    });
  });

  it("says the shape of a video, and keeps the video of a teaser", async () => {
    const sized = { ...VIDEO, width: 1080, height: 1920 };
    await using server = await startPlatform((request) =>
      request.path === "/m/1" ? { body: MP4 } : reply(request),
    );
    redirectHttps(server.address);
    const media = [{ ...sized, url: `${server.address}/m/1` }];
    await publish(server.address, {
      ...WHOLE_INPUT,
      role: "TEASER",
      media,
    });
    const post = server.requests.find(isPost) as Received;
    expect(JSON.parse(post.body.toString())).toMatchObject({
      record: {
        embed: {
          $type: "app.bsky.embed.video",
          aspectRatio: { width: 1080, height: 1920 },
        },
        facets: [{ features: [{ uri: WHOLE_INPUT.link }] }],
      },
    });
  });

  it("makes a card without a picture", async () => {
    const { record } = await send({ media: [], title: "", excerpt: "" });
    expect(record?.embed).toEqual({
      $type: "app.bsky.embed.external",
      external: {
        uri: WHOLE_INPUT.link,
        title: "example.com",
        description: "",
      },
    });
  });

  it("shows up to 4 images with their alt text", async () => {
    const { record } = await send({ link: undefined, media: [image, image] });
    expect(record?.embed).toEqual({
      $type: "app.bsky.embed.images",
      images: [
        { alt: image.alt, image: BLOB },
        { alt: image.alt, image: BLOB },
      ],
    });
  });

  it.each([
    ["5 images", [image, image, image, image, image]],
    ["two videos", [VIDEO, VIDEO]],
    ["an image and a video", [image, VIDEO]],
  ])("posts nothing with %s", async (_, media) => {
    const { error, routes } = await send({ media });
    expect(error?.name).toBe("PostRefused");
    // Only the look at what an earlier try did.
    expect(routes).toEqual([
      "com.atproto.server.createSession",
      "com.atproto.repo.getRecord",
    ]);
  });

  const isThere = (request: Received) =>
    route(request) === "com.atproto.repo.getRecord"
      ? { json: { uri: URI, value: {} } }
      : undefined;

  it.each<[string, PublishInput["media"]]>([
    ["there are too many files now", Array.from({ length: 5 }, () => image)],
    ["a file no longer fits", [{ ...image, bytes: 5 }]],
  ])("still says that it was posted when %s", async (_, media) => {
    const { result } = await send({ media }, isThere);
    expect(result).toEqual({ id: URI, url: LIVE });
  });

  it.each<[string, (request: Received) => Reply | undefined, object]>([
    [
      "the sign-in is refused",
      (request) =>
        route(request) === "com.atproto.server.createSession"
          ? { status: 401, json: { message: "No" } }
          : undefined,
      {},
    ],
    [
      "the server wants fewer requests",
      (request) =>
        route(request) === "com.atproto.repo.getRecord"
          ? { status: 429 }
          : undefined,
      {},
    ],
    ["the password isn't one", () => undefined, { appPassword: "x" }],
  ])("doesn't say refused about a repeat when %s", async (_, answers, more) => {
    const first = await send({ media: [] }, answers, more);
    expect(first.error?.name).not.toBe("Unclear");
    const { error, body } = await send(
      { media: [], repeat: true },
      answers,
      more,
    );
    expect(error?.name).toBe("Unclear");
    expect(error?.message).toMatch(/earlier try/);
    expect(body).toBeUndefined();
  });

  it("has a video processed first, then posts it", async () => {
    let address = "";
    await using server = await startPlatform((request) => {
      if (request.path === "/m/1") return { body: MP4 };
      return reply(request);
    });
    address = server.address;
    redirectHttps(address);
    const media = [{ ...VIDEO, url: `${address}/m/1` }];
    await publish(address, { ...WHOLE_INPUT, media });

    const requests = server.requests.filter(({ path }) => path !== "/m/1");
    expect(requests.map(route)).toEqual([
      "com.atproto.server.createSession",
      "com.atproto.repo.getRecord",
      "com.atproto.server.getServiceAuth",
      "app.bsky.video.uploadVideo",
      "app.bsky.video.getJobStatus",
      "com.atproto.repo.createRecord",
    ]);
    const [, , token, upload, state, post] = requests;
    const host = new URL(address).hostname;
    const asked = new URL(token.path, address).searchParams;
    expect(asked.get("aud")).toBe(`did:web:${host}`);
    expect(asked.get("lxm")).toBe("com.atproto.repo.uploadBlob");
    expect(upload.headers).toMatchObject({
      authorization: "Bearer service-token",
      "content-type": "video/mp4",
      "x-original-host": "video.bsky.app",
    });
    expect(upload.body).toEqual(MP4);
    // The job's status is public.
    expect(state.headers.authorization).toBeUndefined();
    expect(JSON.parse(post.body.toString())).toMatchObject({
      record: {
        embed: { $type: "app.bsky.embed.video", video: BLOB, alt: VIDEO.alt },
      },
    });
  });

  it("takes a video that the service has already", async () => {
    await using server = await startPlatform((request) => {
      if (request.path === "/m/1") return { body: MP4 };
      if (route(request) === "app.bsky.video.uploadVideo") {
        const json = { error: "already_exists", blob: BLOB };
        return { status: 409, json };
      }
      return reply(request);
    });
    redirectHttps(server.address);
    const media = [{ ...VIDEO, url: `${server.address}/m/1` }];
    const result = await publish(server.address, { ...WHOLE_INPUT, media });
    expect(result.url).toBe(LIVE);
  });

  it("posts nothing if the video can't be processed", async () => {
    await using server = await startPlatform((request) => {
      if (request.path === "/m/1") return { body: MP4 };
      if (route(request) === "app.bsky.video.getJobStatus") {
        const jobStatus = { state: "JOB_STATE_FAILED", error: "Bad codec" };
        return { json: { jobStatus } };
      }
      return reply(request);
    });
    redirectHttps(server.address);
    const media = [{ ...VIDEO, url: `${server.address}/m/1` }];
    const error = await errorOf(
      publish(server.address, { ...WHOLE_INPUT, media }),
    );
    expect(error.name).toBe("PostRefused");
    expect(error.message).toContain("Bad codec");
    expect(server.requests.filter(isPost)).toEqual([]);
  });

  /** Publishes a video to a server with some answers of its own. */
  async function sendVideo(answers: (request: Received) => Reply | undefined) {
    // The pauses between two questions about a video pass at once.
    const { setTimeout: later } = globalThis;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      run: () => void,
      ms: number,
    ) => later(run, ms === 1500 ? 0 : ms)) as typeof setTimeout);
    await using server = await startPlatform((request) => {
      if (request.path === "/m/1") return { body: MP4 };
      return answers(request) ?? reply(request);
    });
    redirectHttps(server.address);
    const media = [{ ...VIDEO, url: `${server.address}/m/1` }];
    const [result] = await Promise.allSettled([
      publish(server.address, { ...WHOLE_INPUT, media }),
    ]);
    return {
      url: result.status === "fulfilled" ? result.value.url : undefined,
      error:
        result.status === "rejected" ? (result.reason as Error) : undefined,
      asked: server.requests.filter(
        (request) => route(request) === "app.bsky.video.getJobStatus",
      ).length,
      posts: server.requests.filter(isPost).length,
    };
  }

  const already = { error: "already_exists", message: "Video already exists" };
  const uploadSays = (status: number, json: object) => (request: Received) =>
    route(request) === "app.bsky.video.uploadVideo"
      ? { status, json }
      : undefined;

  it("asks about a video that was processed before, and takes its blob", async () => {
    const outcome = await sendVideo((request) => {
      if (route(request) === "app.bsky.video.getJobStatus") {
        return { status: 409, json: { ...already, blob: BLOB } };
      }
      return uploadSays(409, { ...already, jobId: "job-1" })(request);
    });
    expect(outcome).toMatchObject({ url: LIVE, asked: 1, posts: 1 });
  });

  it("goes on asking after up to 5 failures in a row", async () => {
    let failures = 0;
    const outcome = await sendVideo((request) => {
      if (route(request) !== "app.bsky.video.getJobStatus") return undefined;
      if (failures === 5) return undefined;
      failures++;
      return failures % 2 ? { status: 502 } : "drop";
    });
    expect(outcome).toMatchObject({ url: LIVE, asked: 6, posts: 1 });
  });

  it.each([
    [502, "PostRefused"],
    [429, "RateLimited"],
  ])("gives up after 6 failures in a row: %s", async (status, name) => {
    const outcome = await sendVideo((request) =>
      route(request) === "app.bsky.video.getJobStatus" ? { status } : undefined,
    );
    expect(outcome.error?.name).toBe(name);
    expect(outcome).toMatchObject({ asked: 6, posts: 0 });
  });

  it("doesn't blame the sign-in for a 401 of the video service", async () => {
    const outcome = await sendVideo(
      uploadSays(401, { error: "unconfirmed_email", message: "Confirm it" }),
    );
    expect(outcome.error?.name).toBe("PostRefused");
    expect(outcome.error?.message).toContain("Confirm it");
    expect(outcome.posts).toBe(0);
  });

  it("sends the language of the connection", async () => {
    const { record } = await send({ media: [] }, undefined, {
      language: " de, en-GB ",
    });
    expect(record?.langs).toEqual(["de", "en-GB"]);
  });

  it("finds the person's own server from the handle", async () => {
    await using server = await startPlatform(reply);
    redirectHttps(server.address);
    await runPublish(blueskyPublishAction, fields(), {
      ...WHOLE_INPUT,
      media: [],
    });
    const asked = server.requests.map((request) => [
      request.headers["x-original-host"],
      route(request),
    ]);
    expect(asked).toEqual([
      ["public.api.bsky.app", "com.atproto.identity.resolveHandle"],
      ["plc.directory", `/${DID}`],
      ["pds.example", "com.atproto.server.createSession"],
      ["pds.example", "com.atproto.repo.getRecord"],
      ["pds.example", "com.atproto.repo.createRecord"],
    ]);
  });

  it.each([
    ["names another handle", ["at://someone.else"]],
    ["names none", undefined],
  ])(
    "gives the password to no server whose document %s",
    async (_, alsoKnownAs) => {
      await using server = await startPlatform((request) =>
        route(request) === `/${DID}`
          ? {
              json: {
                id: DID,
                alsoKnownAs,
                service: [
                  {
                    id: "#atproto_pds",
                    serviceEndpoint: "https://pds.example",
                  },
                ],
              },
            }
          : reply(request),
      );
      redirectHttps(server.address);
      const error = await errorOf(
        runPublish(blueskyPublishAction, fields(), {
          ...WHOLE_INPUT,
          media: [],
        }),
      );
      expect(error.name).toBe("PostRefused");
      expect(error.message).toMatch(/exactly/);
      expect(server.requests.map(route)).not.toContain(
        "com.atproto.server.createSession",
      );
    },
  );

  it("says that the handle decides where the password goes", () => {
    expect(blueskyAuth.props.handle.description).toMatch(/password.*exactly/);
  });

  it("refuses the account's own password", async () => {
    const { error, requests } = await send({ media: [] }, undefined, {
      appPassword: "Tr0ub4dor&3",
    });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).toMatch(/app password/);
    expect(error?.message).not.toContain("Tr0ub4dor");
    expect(requests).toEqual([]);
  });

  it("posts nothing for a deactivated account", async () => {
    const { error, routes } = await send({ media: [] }, (request) =>
      route(request) === "com.atproto.server.createSession"
        ? { json: { did: DID, handle: HANDLE, accessJwt: "j", active: false } }
        : undefined,
    );
    expect(error?.name).toBe("PostRefused");
    expect(routes).toHaveLength(1);
  });

  it("waits as long as the rate limit says", async () => {
    const reset = String(Math.floor(Date.now() / 1000) + 90);
    const { error } = await send({ media: [] }, (request) =>
      isPost(request)
        ? { status: 429, headers: { "ratelimit-reset": reset } }
        : undefined,
    );
    expect(error?.message).toMatch(/retry after (8\d|90) s$/);
  });

  it("keeps the session's token out of errors", async () => {
    const jwt = "eyJhbGciOiJFUzI1NksifQ.eyJzdWIiOiJkaWQifQ.c2lnbmF0dXJl";
    const { error } = await send({ media: [] }, (request) => {
      if (route(request) === "com.atproto.server.createSession") {
        return { json: { did: DID, handle: HANDLE, accessJwt: jwt } };
      }
      return isPost(request)
        ? { status: 400, json: { message: `Bad token ${jwt}` } }
        : undefined;
    });
    expect(error?.name).toBe("PostRefused");
    expect(error?.message).not.toContain("eyJ");
  });
});

describe("the Bluesky connection", () => {
  testsOfConnection({
    auth: blueskyAuth,
    fields,
    isPost,
    reply,
    refusal: (reason) => ({ error: "InvalidRequest", message: reason }),
    secrets: [PASSWORD],
    account: () => `@${HANDLE}`,
  });
});

/** The same input gives a problem before the review: see `lib/compose`. */
describe("what the module says of it", () => {
  it("names the tags that the piece leaves out", async () => {
    const given = ["news", "a".repeat(65), ..."b c d e f g h i j".split(" ")];
    const input = { tags: given, text: "Some #News.", media: [] };
    const { record } = await send(input);
    const lost = blueskyModule.content.tags!.lost(given, input.text);
    const leftOut = [...lost.tooLong, ...lost.tooMany];
    expect(leftOut).toStrictEqual(["a".repeat(65), "j"]);
    expect(record?.tags).toStrictEqual(
      given.filter((tag) => tag !== "news" && !leftOut.includes(tag)),
    );
  });
});
