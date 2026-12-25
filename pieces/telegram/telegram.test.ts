import type { PublishInput } from "../../integrations/types.js";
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
import { telegram } from "./index.js";
import { telegramPublishAction } from "./lib/actions/publish.js";
import { telegramAuth } from "./lib/auth.js";

const TOKEN = "4711:AAH-geheim_token99";
const LIVE = "https://t.me/tide_news/7";

const fields = (chat = "@tide_news") => ({
  botToken: ` ${TOKEN}\n`,
  chat,
});

const publish = (address: string, input: PublishInput, chat?: string) => {
  redirectHttps(address);
  return runPublish(telegramPublishAction, fields(chat), input);
};

const method = ({ path }: Received) =>
  path.split("?")[0].split("/").at(-1) ?? "";

const isPost = (request: Received) =>
  ["sendMessage", "sendPhoto", "sendVideo"].includes(method(request));

const CHANNEL = {
  id: -100123,
  type: "channel",
  title: "Tide news",
  username: "tide_news",
};

const ok = (result: unknown): Reply => ({ json: { ok: true, result } });

/** A server on which everything works. */
function reply(request: Received): Reply {
  switch (method(request)) {
    case "getMe":
      return ok({ id: 42, is_bot: true, username: "masthead_bot" });
    case "getChat":
      return ok(CHANNEL);
    case "getChatMember":
      return ok({ status: "administrator", can_post_messages: true });
    default:
      return isPost(request)
        ? ok({ message_id: 7, chat: CHANNEL })
        : { status: 404 };
  }
}

const image = WHOLE_INPUT.media[0];

/** Publishes to a server with some answers of its own. */
async function send(
  input: Partial<PublishInput>,
  answers: (request: Received) => Reply | undefined = () => undefined,
  chat?: string,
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
    chat,
  );
  const [result] = await Promise.allSettled([done]);
  return {
    result: result.status === "fulfilled" ? result.value : undefined,
    error: result.status === "rejected" ? (result.reason as Error) : undefined,
    requests: server.requests.filter(({ path }) => path !== "/m/1"),
  };
}

async function form({ body, headers }: Received) {
  return new Response(new Uint8Array(body), {
    headers: { "content-type": headers["content-type"] ?? "" },
  }).formData();
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the Telegram piece", () => {
  it("lists every block", () => {
    expect(Object.keys(telegram.actions())).toEqual(["publish"]);
    expect(Object.keys(telegram.triggers())).toEqual([]);
  });

  testsOfPublishing({
    publish,
    isPost,
    reply,
    published: { id: "7", url: LIVE },
    refusal: (description) => ({ ok: false, description }),
    secrets: [TOKEN],
    loadsMedia: true,
    sendsAlt: "Telegram's Bot API has no alt text for photos or videos.",
    sendsCanonical: "Telegram has no field for the original of a post.",
  });

  it("sends a text as it is, with no parse mode", async () => {
    const text = "*Not bold* _nor_ <b>this</b> https://example.com/main";
    const { requests } = await send({ text, media: [] });
    expect(requests).toHaveLength(1);
    expect(requests[0].path).toBe(`/bot${TOKEN}/sendMessage`);
    expect(requests[0].headers["x-original-host"]).toBe("api.telegram.org");
    expect(JSON.parse(requests[0].body.toString())).toEqual({
      chat_id: "@tide_news",
      text,
      link_preview_options: { url: WHOLE_INPUT.link },
    });
  });

  it("sends a photo with the text as its caption", async () => {
    const { requests } = await send({ media: [image] });
    expect(requests.map(method)).toEqual(["sendPhoto"]);
    const sent = await form(requests[0]);
    expect(sent.get("chat_id")).toBe("@tide_news");
    expect(sent.get("caption")).toBe(WHOLE_INPUT.text.replaceAll("\n", "\r\n"));
    expect(sent.get("parse_mode")).toBeNull();
    expect(sent.get("photo")).toMatchObject({ name: "image.png" });
  });

  it("sends a video", async () => {
    const video = {
      ...image,
      kind: "VIDEO" as const,
      mimeType: "video/mp4",
      bytes: MP4.length,
    };
    const { requests } = await send({ media: [video] });
    expect(requests.map(method)).toEqual(["sendVideo"]);
    expect((await form(requests[0])).get("video")).toMatchObject({
      name: "video.mp4",
    });
  });

  it.each([
    ["a text too long for a caption", { text: "a".repeat(1025) }],
    ["two files", { media: [image, image] }],
    ["a text that is too long", { text: "a".repeat(4097), media: [] }],
    ["nothing to send", { text: " ", media: [] }],
  ])("posts nothing with %s", async (_, input) => {
    const { error, requests } = await send({ media: [image], ...input });
    expect(error?.name).toBe("PostRefused");
    expect(requests).toEqual([]);
  });

  it("takes a caption of 1,024 characters and a text of 4,096", async () => {
    const caption = await send({ text: "👋".repeat(1024), media: [image] });
    expect(caption.result?.url).toBe(LIVE);
    const text = await send({ text: "👋".repeat(4096), media: [] });
    expect(text.result?.url).toBe(LIVE);
  });

  it.each([
    ["a private chat", { id: 5, type: "private", username: "anna" }],
    ["a group without a name", { id: -5, type: "supergroup" }],
    ["no chat", undefined],
  ])("has no link for %s", async (_, chat) => {
    const { result } = await send({ media: [] }, (request) =>
      isPost(request) ? ok({ message_id: 7, chat }) : undefined,
    );
    expect(result).toEqual({ id: "7", url: null });
  });

  it.each([
    ["tide_news", "@tide_news"],
    [" https://t.me/tide_news ", "@tide_news"],
    ["-1001234567890", "-1001234567890"],
  ])("reads the chat %j", async (typed, chat) => {
    const { requests } = await send({ media: [] }, undefined, typed);
    expect(JSON.parse(requests[0].body.toString())).toMatchObject({
      chat_id: chat,
    });
  });

  it("waits as long as Telegram says", async () => {
    const { error } = await send({ media: [] }, () => ({
      status: 429,
      json: { ok: false, parameters: { retry_after: 17 } },
    }));
    expect(error?.name).toBe("RateLimited");
    expect(error?.message).toMatch(/retry after 17 s$/);
  });

  it("keeps the token out when the server can't be reached", async () => {
    const { address, [Symbol.asyncDispose]: stop } = await startPlatform(
      () => ({}),
    );
    await stop();
    const error = await errorOf(
      publish(address, { ...WHOLE_INPUT, media: [] }),
    );
    expect(error.name).toBe("PostRefused");
    expect(error.message).not.toContain("geheim");
  });
});

describe("the Telegram connection", () => {
  it("says under each field where its own value is found", () => {
    const { botToken, chat } = telegramAuth.props;
    expect(botToken.description).toMatch(/@BotFather.*\/newbot/);
    expect(botToken.description).not.toContain("getUpdates");
    expect(chat.description).toMatch(/@mychannel.*getUpdates/);
  });

  testsOfConnection({
    auth: telegramAuth,
    fields: (address) => {
      redirectHttps(address);
      return fields();
    },
    isPost,
    reply,
    refusal: (description) => ({ ok: false, description }),
    secrets: [TOKEN],
    account: () => "@tide_news",
  });

  async function check(member: unknown, chat: unknown = CHANNEL) {
    await using server = await startPlatform((request) => {
      if (method(request) === "getChatMember") return ok(member);
      if (method(request) === "getChat") return ok(chat);
      return reply(request);
    });
    redirectHttps(server.address);
    const given = { auth: fields() } as never;
    return {
      result: await telegramAuth.validate?.(given),
      name: await telegramAuth.getConnectionIdentifier?.(given),
      asked: server.requests.map(({ path }) => path),
    };
  }

  const GROUP = { id: -9, type: "supergroup", title: "Crew", permissions: {} };

  it.each([
    ["no administrator of the channel", { status: "member" }, CHANNEL],
    ["not in the chat", { status: "left" }, GROUP],
    [
      "an administrator who may not post",
      { status: "administrator", can_post_messages: false },
      CHANNEL,
    ],
    [
      "not allowed to write in the group",
      { status: "restricted", is_member: true, can_send_messages: false },
      GROUP,
    ],
    [
      "a member of a group in which members may not write",
      { status: "member" },
      { ...GROUP, permissions: { can_send_messages: false } },
    ],
  ])("says that the bot can't post: %s", async (_, member, chat) => {
    const { result } = await check(member, chat);
    expect(result?.valid).toBe(false);
  });

  it.each([
    ["the channel's owner", { status: "creator" }, CHANNEL],
    ["a member of a group", { status: "member" }, GROUP],
  ])("passes for %s", async (_, member, chat) => {
    const { result } = await check(member, chat);
    expect(result).toEqual({ valid: true });
  });

  it("asks about the bot itself, and calls a private chat by its title", async () => {
    const { name, asked } = await check({ status: "member" }, GROUP);
    expect(name).toBe("Crew");
    expect(asked).toContain(
      `/bot${TOKEN}/getChatMember?chat_id=%40tide_news&user_id=42`,
    );
  });
});
