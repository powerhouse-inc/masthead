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
import { discord } from "./index.js";
import { discordPublishAction } from "./lib/actions/publish.js";
import { discordAuth } from "./lib/auth.js";

const TOKEN = "hook-geheim_Xy12345678";
const HOOK = `/api/webhooks/998877665544/${TOKEN}`;
const LIVE = "https://discord.com/channels/111/222/333";

const publish = (address: string, input: PublishInput, more = {}) =>
  runPublish(
    discordPublishAction,
    { webhookUrl: ` ${address}${HOOK}\n`, ...more },
    input,
  );

const isPost = ({ method, path }: Received) =>
  method === "POST" && path.startsWith(HOOK);

/** A server on which everything works. */
function reply(request: Received): Reply {
  if (!request.path.startsWith(HOOK)) return { status: 404 };
  return request.method === "GET"
    ? { json: { guild_id: "111", channel_id: "222", name: "Tide bot" } }
    : { json: { id: "333", channel_id: "222" } };
}

const image = WHOLE_INPUT.media[0];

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
  return {
    result: result.status === "fulfilled" ? result.value : undefined,
    error: result.status === "rejected" ? (result.reason as Error) : undefined,
    requests: server.requests.filter(({ path }) => path !== "/m/1"),
  };
}

const sentJson = ({ body }: Received) =>
  JSON.parse(body.toString()) as Record<string, unknown>;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the Discord piece", () => {
  it("lists every block", () => {
    expect(Object.keys(discord.actions())).toEqual(["publish"]);
    expect(Object.keys(discord.triggers())).toEqual([]);
  });

  testsOfPublishing({
    publish,
    isPost,
    reply,
    published: { id: "333", url: LIVE },
    refusal: (message) => ({ message, code: 50035 }),
    secrets: [TOKEN],
    loadsMedia: true,
    sendsAlt: true,
    sendsCanonical: "Discord has no field for the original of a message.",
  });

  it("asks for the server, then posts and waits for the message", async () => {
    const { requests } = await send({ media: [] });
    expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      `GET ${HOOK}`,
      `POST ${HOOK}?wait=true`,
    ]);
    expect(sentJson(requests[1])).toEqual({
      content: WHOLE_INPUT.text,
      allowed_mentions: { parse: [] },
    });
  });

  it.each([[[]], [[image]]])(
    "escapes what Discord would format, with files: %j",
    async (media) => {
      const text = "*a* _b_ # c\n> d `e` https://example.com/f_g_h";
      const { requests } = await send({ text, media });
      const post = requests[1];
      const json =
        media.length === 0
          ? post.body.toString()
          : ((
              await new Response(new Uint8Array(post.body), {
                headers: {
                  "content-type": post.headers["content-type"] ?? "",
                },
              }).formData()
            ).get("payload_json") as string);
      expect((JSON.parse(json) as { content: string }).content).toBe(
        "\\*a\\* \\_b\\_ # c\n\\> d \\`e\\` https://example.com/f_g_h",
      );
    },
  );

  it("counts the text as Discord gets it", async () => {
    const at = async (text: string) =>
      (await send({ text, media: [] })).error?.name;
    expect(await at("*".repeat(1000))).toBeUndefined();
    expect(await at("*".repeat(1001))).toBe("PostRefused");
  });

  it("notifies everyone only if the connection allows it", async () => {
    const { requests } = await send(
      { text: "@everyone <@123> look", media: [] },
      undefined,
      { allowEveryone: true },
    );
    expect(sentJson(requests[1])).toMatchObject({
      allowed_mentions: { parse: ["everyone"] },
    });
  });

  it("uploads the file with the message, with its alt text", async () => {
    const { requests } = await send({ media: [image] });
    const post = requests[1];
    const sent = await new Response(new Uint8Array(post.body), {
      headers: { "content-type": post.headers["content-type"] ?? "" },
    }).formData();
    expect(JSON.parse(sent.get("payload_json") as string)).toEqual({
      content: WHOLE_INPUT.text,
      allowed_mentions: { parse: [] },
      attachments: [{ id: 0, filename: "image.png", description: image.alt }],
    });
    expect(sent.get("files[0]")).toMatchObject({ name: "image.png" });
  });

  it("posts into the thread of the address", async () => {
    await using server = await startPlatform(reply);
    await runPublish(
      discordPublishAction,
      { webhookUrl: `${server.address}${HOOK}?thread_id=444` },
      { ...WHOLE_INPUT, media: [] },
    );
    expect(server.requests.map(({ path }) => path)).toEqual([
      HOOK,
      `${HOOK}?wait=true&thread_id=444`,
    ]);
  });

  it.each([
    ["a text that is too long", { text: "a".repeat(2001), media: [] }],
    [
      "alt text that is too long",
      { media: [{ ...image, alt: "a".repeat(1025) }] },
    ],
    ["nothing to send", { text: " ", media: [] }],
  ])("posts nothing with %s", async (_, input) => {
    const { error, requests } = await send(input);
    expect(error?.name).toBe("PostRefused");
    expect(requests).toEqual([]);
  });

  it.each([
    "https://discord.com/channels/1/2",
    "https://example.com/api/webhooks/1",
    "discord.com/api/webhooks/1/x",
  ])("takes no other address: %s", async (webhookUrl) => {
    const error = await errorOf(
      runPublish(discordPublishAction, { webhookUrl }, WHOLE_INPUT),
    );
    expect(error.name).toBe("PostRefused");
  });

  it("returns no link if the server isn't known", async () => {
    const { result } = await send({ media: [] }, (request) =>
      request.method === "GET" ? { json: { channel_id: "222" } } : undefined,
    );
    expect(result).toEqual({ id: "333", url: null });
  });

  it("waits as long as Discord says", async () => {
    const { error } = await send({ media: [] }, (request) =>
      isPost(request)
        ? { status: 429, json: { message: "Slow", retry_after: 64.57 } }
        : undefined,
    );
    expect(error?.message).toMatch(/retry after 65 s$/);
  });
});

describe("the Discord connection", () => {
  testsOfConnection({
    auth: discordAuth,
    fields: (address) => ({ webhookUrl: `${address}${HOOK}` }),
    isPost,
    reply,
    refusal: (message) => ({ message, code: 0 }),
    secrets: [TOKEN],
    account: () => "Tide bot",
  });
});
