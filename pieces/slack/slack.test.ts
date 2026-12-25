import type { PublishInput } from "../../integrations/types.js";
import {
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
import { slack } from "./index.js";
import { slackPublishAction } from "./lib/actions/publish.js";
import { slackAuth } from "./lib/auth.js";

const TOKEN = "xoxb-4711-geheim-AbCdEf";
const CHANNEL = "C0123ABCD";
const LIVE = `https://crew.slack.com/archives/${CHANNEL}/p1700000000000100`;
const TS = "1700000000.000100";

const fields = (channel = CHANNEL) => ({
  botToken: ` ${TOKEN}\n`,
  channel: ` ${channel} `,
});

const publish = (address: string, input: PublishInput, more = {}) => {
  redirectHttps(address);
  return runPublish(slackPublishAction, { ...fields(), ...more }, input);
};

const method = ({ path }: Received) => path.split("?")[0].replace("/api/", "");

const isPost = (request: Received) =>
  ["chat.postMessage", "files.completeUploadExternal"].includes(
    method(request),
  );

const ok = (more: object = {}): Reply => ({ json: { ok: true, ...more } });

const shares = { private: { [CHANNEL]: [{ ts: TS }] } };

/** A server on which everything works. */
function reply(request: Received): Reply {
  switch (method(request)) {
    case "auth.test":
      return {
        headers: { "x-oauth-scopes": "chat:write,files:write,channels:read" },
        json: { ok: true, team: "Crew", user: "masthead" },
      };
    case "conversations.info":
      return ok({ channel: { name: "news", is_member: true } });
    case "files.getUploadURLExternal":
      return ok({
        upload_url: "https://files.slack.com/upload/v1/abc",
        file_id: "F1",
      });
    case "/upload/v1/abc":
      return { body: "OK - 28" };
    case "files.completeUploadExternal":
      return ok({ files: [{ id: "F1", shares }] });
    case "chat.postMessage":
      return ok({ channel: CHANNEL, ts: TS });
    case "chat.getPermalink":
      return ok({ permalink: LIVE });
    default:
      return { status: 404 };
  }
}

const image = WHOLE_INPUT.media[0];

/** Publishes to a server with some answers of its own. */
async function send(
  input: Partial<PublishInput>,
  answers: (request: Received) => Reply | undefined = () => undefined,
  more = {},
) {
  await using server = await startPlatform((request) => {
    if (request.path === "/m/1") return { body: PNG };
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
  return {
    result: result.status === "fulfilled" ? result.value : undefined,
    error: result.status === "rejected" ? (result.reason as Error) : undefined,
    requests,
    methods: requests.map(method),
  };
}

const sentJson = ({ body }: Received) =>
  JSON.parse(body.toString()) as Record<string, unknown>;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the Slack piece", () => {
  it("lists every block", () => {
    expect(Object.keys(slack.actions())).toEqual(["publish"]);
    expect(Object.keys(slack.triggers())).toEqual([]);
  });

  testsOfPublishing({
    publish,
    isPost,
    reply,
    published: { id: TS, url: LIVE },
    refusal: (error) => ({ ok: false, error }),
    secrets: [TOKEN],
    loadsMedia: true,
    sendsAlt: true,
    sendsCanonical: "Slack has no field for the original of a message.",
  });

  /** A message's one block, of one section with these elements. */
  const rich = (...elements: object[]) => [
    {
      type: "rich_text",
      elements: [{ type: "rich_text_section", elements }],
    },
  ];
  const plain = (text: string) => ({ type: "text", text });

  /** The blocks of the one request that posts, with or without a file. */
  async function blocksOf(text: string, withFile: boolean, more = {}) {
    const media = withFile ? [image] : [];
    const { requests } = await send({ text, media }, undefined, more);
    const post = requests.find(isPost) as Received;
    if (!withFile) return sentJson(post)["blocks"];
    const form = new URLSearchParams(post.body.toString());
    expect(form.has("initial_comment")).toBe(false);
    return JSON.parse(form.get("blocks") as string) as unknown;
  }

  const MARKUP = "*a* _b_ ~c~ `d` & <e> > f <!channel> <@U1>\n- g @channel";

  it.each([false, true])(
    "shows the text as it is, with a file: %s",
    async (withFile) => {
      expect(await blocksOf(MARKUP, withFile)).toEqual(rich(plain(MARKUP)));
    },
  );

  it.each([false, true])(
    "keeps links clickable, with a file: %s",
    async (withFile) => {
      const text = "See https://example.com/a_b_?x=1&y=2, then *go*";
      expect(await blocksOf(text, withFile)).toEqual(
        rich(
          plain("See "),
          { type: "link", url: "https://example.com/a_b_?x=1&y=2" },
          plain(", then *go*"),
        ),
      );
    },
  );

  it.each([false, true])(
    "notifies the channel only if the connection allows it, with a file: %s",
    async (withFile) => {
      const text = "@channel and @here, not a@here.com <!everyone>";
      expect(await blocksOf(text, withFile, { allowEveryone: true })).toEqual(
        rich(
          { type: "broadcast", range: "channel" },
          plain(" and "),
          { type: "broadcast", range: "here" },
          plain(", not a@here.com <!everyone>"),
        ),
      );
    },
  );

  it("makes no link of an address without a host", async () => {
    const text = "Type https://. and https://?q first";
    expect(await blocksOf(text, false)).toEqual(rich(plain(text)));
  });

  it("sends a text for notifications that mentions nobody", async () => {
    const { requests, methods, result } = await send(
      { text: "a <!channel> & @channel", media: [] },
      undefined,
      { allowEveryone: true },
    );
    expect(methods).toEqual(["chat.postMessage", "chat.getPermalink"]);
    expect(requests[0].headers).toMatchObject({
      authorization: `Bearer ${TOKEN}`,
      "x-original-host": "slack.com",
    });
    expect(sentJson(requests[0])).toMatchObject({
      channel: CHANNEL,
      text: "a &lt;!channel&gt; &amp; @channel",
      mrkdwn: false,
    });
    expect(requests[1].path).toBe(
      `/api/chat.getPermalink?channel=${CHANNEL}&message_ts=${TS}`,
    );
    expect(result).toEqual({ id: TS, url: LIVE });
  });

  it("counts the text as Slack gets it", async () => {
    const at = async (text: string) =>
      (await send({ text, media: [] })).error?.name;
    expect(await at("&".repeat(800))).toBeUndefined();
    expect(await at("&".repeat(801))).toBe("PostRefused");
  });

  it("uploads a file with its alt text, and shares it with the text", async () => {
    const { requests, methods, result } = await send({ media: [image] });
    expect(methods).toEqual([
      "files.getUploadURLExternal",
      "/upload/v1/abc",
      "files.completeUploadExternal",
      "chat.getPermalink",
    ]);
    const [ask, upload, complete] = requests;
    expect(
      Object.fromEntries(new URLSearchParams(ask.body.toString())),
    ).toEqual({
      filename: "image.png",
      length: String(PNG.length),
      alt_txt: image.alt,
    });
    expect(upload.headers.authorization).toBeUndefined();
    expect(upload.headers["x-original-host"]).toBe("files.slack.com");
    expect(upload.body).toEqual(PNG);
    const shared = Object.fromEntries(
      new URLSearchParams(complete.body.toString()),
    );
    expect(Object.keys(shared)).toEqual(["files", "channel_id", "blocks"]);
    expect(JSON.parse(shared["files"])).toEqual([
      { id: "F1", title: "image.png" },
    ]);
    expect(shared["channel_id"]).toBe(CHANNEL);
    expect(result).toEqual({ id: TS, url: LIVE });
  });

  it("has no link while Slack still works on the file", async () => {
    const { result, methods } = await send({ media: [image] }, (request) =>
      method(request) === "files.completeUploadExternal"
        ? ok({ files: [{ id: "F1" }] })
        : undefined,
    );
    expect(result).toEqual({ id: "F1", url: null });
    expect(methods).not.toContain("chat.getPermalink");
  });

  it.each<[string, Reply]>([
    ["is refused", { json: { ok: false, error: "message_not_found" } }],
    ["fails", { status: 500 }],
    ["is dropped", "drop"],
  ])("still succeeds if asking for the link %s", async (_, answer) => {
    const { result } = await send({ media: [] }, (request) =>
      method(request) === "chat.getPermalink" ? answer : undefined,
    );
    expect(result).toEqual({ id: TS, url: null });
  });

  const answerTo = (error: string) => (request: Received) =>
    isPost(request) ? { json: { ok: false, error } } : undefined;

  it.each([
    ["channel_not_found", "PostRefused"],
    ["not_in_channel", "PostRefused"],
    ["is_archived", "PostRefused"],
    ["msg_too_long", "PostRefused"],
    ["invalid_blocks", "PostRefused"],
    ["msg_blocks_too_long", "PostRefused"],
    ["invalid_auth", "SignInExpired"],
    ["token_revoked", "SignInExpired"],
    ["ratelimited", "RateLimited"],
    // Slack says that part of it may have happened.
    ["fatal_error", "Unclear"],
    ["internal_error", "Unclear"],
    ["service_unavailable", "Unclear"],
    ["request_timeout", "Unclear"],
    ["something_new", "Unclear"],
  ])("reads Slack's 200 with %s", async (code, name) => {
    for (const media of [[], [image]]) {
      const { error } = await send({ media }, answerTo(code));
      expect(error?.name).toBe(name);
    }
  });

  it("says how to let the app into the channel", async () => {
    const { error } = await send({ media: [] }, answerTo("not_in_channel"));
    expect(error?.message).toContain("/invite");
  });

  it("shares nothing if the upload fails", async () => {
    const { error, methods } = await send({ media: [image] }, (request) =>
      method(request) === "/upload/v1/abc" ? { status: 500 } : undefined,
    );
    expect(error).toBeDefined();
    expect(methods).not.toContain("files.completeUploadExternal");
  });

  it.each([
    ["a text that would be split", { text: "a".repeat(4001), media: [] }],
    [
      "alt text that is too long",
      { media: [{ ...image, alt: "a".repeat(1001) }] },
    ],
    ["nothing to send", { text: " ", media: [] }],
  ])("posts nothing with %s", async (_, input) => {
    const { error, requests } = await send(input);
    expect(error?.name).toBe("PostRefused");
    expect(requests).toEqual([]);
  });

  it("wants the channel's id, not its name", async () => {
    const { error, requests } = await send({ media: [] }, undefined, {
      channel: "#news",
    });
    expect(error?.name).toBe("PostRefused");
    expect(requests).toEqual([]);
  });
});

describe("the Slack connection", () => {
  it("leads from Create New App to the permissions step by step", () => {
    expect(slackAuth.props.botToken.description).toMatch(
      /Create New App.*Pick features.*Continue.*workspace.*Create.*OAuth & Permissions/,
    );
  });

  testsOfConnection({
    auth: slackAuth,
    fields: (address) => {
      redirectHttps(address);
      return fields();
    },
    isPost,
    reply,
    refusal: (error) => ({ ok: false, error }),
    secrets: [TOKEN],
    account: () => "#news in Crew",
  });

  async function check(
    scopes: string,
    channel: Reply = ok({ channel: { name: "news", is_member: true } }),
  ) {
    await using server = await startPlatform((request) => {
      if (method(request) === "auth.test") {
        return {
          headers: { "x-oauth-scopes": scopes },
          json: { ok: true, team: "Crew" },
        };
      }
      return method(request) === "conversations.info"
        ? channel
        : reply(request);
    });
    redirectHttps(server.address);
    const given = { auth: fields() } as never;
    return {
      result: await slackAuth.validate?.(given),
      name: await slackAuth.getConnectionIdentifier?.(given),
      asked: server.requests.map(method),
    };
  }

  it.each(["chat:write", "files:write"])(
    "says which permission is missing with only %s",
    async (scopes) => {
      const { result } = await check(scopes);
      expect(result).toMatchObject({ valid: false });
      expect(JSON.stringify(result)).toMatch(/files:write/);
    },
  );

  it("passes without looking at the channel if it may not", async () => {
    const { result, name, asked } = await check("chat:write,files:write");
    expect(result).toEqual({ valid: true });
    expect(name).toBe("Crew");
    expect(asked).not.toContain("conversations.info");
  });

  it("says that the app isn't in the channel", async () => {
    const { result } = await check(
      "chat:write,files:write,channels:read",
      ok({ channel: { name: "news", is_member: false } }),
    );
    expect(JSON.stringify(result)).toMatch(/\/invite/);
  });

  it("passes for a private channel that it may not look at", async () => {
    const { result } = await check("chat:write,files:write,channels:read", {
      json: { ok: false, error: "missing_scope" },
    });
    expect(result).toEqual({ valid: true });
  });
});
