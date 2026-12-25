/**
 * For the tests of the pieces: a server that plays the platform, and the tests
 * that every piece must pass. Never import this from a piece.
 */
import http, { createServer, type IncomingHttpHeaders } from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import {
  AppConnectionType,
  createMockActionContext,
} from "@powerhousedao/pieces-framework";
import type { PublishInput } from "../../integrations/types.js";
import { isCertain } from "./errors.js";
import type { Published } from "./publish.js";

export interface Received {
  method: string;
  /** With the query. */
  path: string;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

/** How the platform answers. */
export type Reply =
  | {
      status?: number;
      headers?: Record<string, string>;
      json?: unknown;
      body?: string | Uint8Array;
    }
  /** Takes the request and closes the connection. */
  | "drop"
  /** Starts a 200 and closes the connection in the middle of it. */
  | "cut"
  /** Takes the request and never answers. */
  | "hang";

export interface Platform extends AsyncDisposable {
  /** Such as `http://127.0.0.1:12345`. */
  address: string;
  requests: Received[];
}

/** Starts a server on a free port of this computer. */
export async function startPlatform(
  answer: (request: Received) => Reply,
): Promise<Platform> {
  const requests: Received[] = [];
  const server = createServer((incoming, outgoing) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", () => {
      const request: Received = {
        method: incoming.method ?? "",
        path: incoming.url ?? "",
        headers: incoming.headers,
        body: Buffer.concat(chunks),
      };
      requests.push(request);
      const reply = answer(request);
      if (reply === "hang") return;
      if (reply === "drop") {
        incoming.socket.destroy();
        return;
      }
      if (reply === "cut") {
        outgoing.writeHead(200, { "content-length": "1000" });
        outgoing.write('{"id":', () => incoming.socket.destroy());
        return;
      }
      const { status = 200, headers = {}, json, body } = reply;
      outgoing.writeHead(status, {
        ...(json === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      });
      outgoing.end(json === undefined ? body : JSON.stringify(json));
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    address: `http://127.0.0.1:${port}`,
    requests,
    async [Symbol.asyncDispose]() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/**
 * Sends every `https` request to a test platform instead, for platforms whose
 * address is fixed. The header `x-original-host` says where it was meant to go.
 * Undo it with `vi.restoreAllMocks()`.
 */
export function redirectHttps(address: string): void {
  vi.spyOn(https, "request").mockImplementation(((
    url: URL,
    options: http.RequestOptions,
  ) => {
    const outgoing = http.request(
      new URL(url.pathname + url.search, address),
      options,
    );
    outgoing.setHeader("x-original-host", url.host);
    return outgoing;
  }) as typeof https.request);
}

/** The error a promise ends with. Fails if it doesn't. */
export async function errorOf(promise: Promise<unknown>): Promise<Error> {
  const outcome = await promise.then(
    () => undefined,
    (error: unknown) => error,
  );
  if (!(outcome instanceof Error)) throw new Error("It didn't fail.");
  return outcome;
}

const start = (...bytes: number[]) =>
  Buffer.concat([Buffer.from(bytes), Buffer.from("the rest of the file")]);

/** Files with the first bytes of their type, and nothing real after them. */
export const PNG = start(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
export const JPEG = start(0xff, 0xd8, 0xff, 0xe0);
export const MP4 = Buffer.from("\0\0\0\x18ftypisom\0\0\0\0isommp42 and so on");

/** Every field, with values that are easy to find where they don't belong. */
export const WHOLE_INPUT: Required<PublishInput> = {
  role: "COPY",
  title: "A title nobody should quote",
  // Short lines, because a platform may quote them on one line.
  text: "The unpublished words.\nWe are\nsold To\nAcme Ltd\nFor 9 m\nEUR On\nFriday.\nMore: https://example.com/main",
  html: "<p>The unpublished words in HTML.</p>",
  markdown: "The **unpublished** words in Markdown.",
  excerpt: "A summary nobody should quote",
  tags: ["harbour", "sunrise"],
  link: "https://example.com/main",
  canonicalUrl: "https://example.com/original",
  media: [
    {
      url: "https://masthead.example/m/1",
      kind: "IMAGE",
      mimeType: "image/png",
      bytes: PNG.length,
      alt: "A picture nobody should describe",
      aiGenerated: true,
    },
  ],
  deliveryId: "delivery-1",
  repeat: false,
};

/**
 * A sign-in with OAuth 2.0 as the engine hands it to a piece. The action and
 * the checks of the connection get the same.
 */
export const oauthSignIn = (
  accessToken: string,
  scope: string,
  tokenUrl = "https://platform.example/oauth/token",
) => ({
  type: AppConnectionType.OAUTH2,
  client_id: "app-1",
  client_secret: "client-geheim-1234",
  access_token: accessToken,
  refresh_token: "refresh-geheim-1234",
  token_type: "Bearer",
  token_url: tokenUrl,
  scope,
  data: { access_token: accessToken, scope, token_type: "bearer" },
});

/**
 * Runs a piece's action as the engine does, with the fields of its `auth` or
 * with an `oauthSignIn`.
 */
export function runPublish(
  action: { run: (context: never) => Promise<unknown> },
  fields: Record<string, unknown>,
  input: PublishInput,
): Promise<Published> {
  const context = {
    ...createMockActionContext({ propsValue: { ...input } }),
    auth:
      fields.type === AppConnectionType.OAUTH2
        ? fields
        : { type: AppConnectionType.CUSTOM_AUTH, props: fields },
  };
  return action.run(context as never) as Promise<Published>;
}

/** Fails if a message has a credential in it, or three words of the post. */
function expectNoLeak(
  message: string,
  secrets: readonly string[],
  input: PublishInput = WHOLE_INPUT,
): void {
  const line = (text: string) => text.replace(/\s+/g, " ").toLowerCase();
  const said = line(message);
  for (const secret of secrets) {
    expect(message).not.toContain(secret);
    expect(message).not.toContain(Buffer.from(secret).toString("base64"));
  }
  const { title, text, html, markdown, excerpt, tags, media } = input;
  const alts = media.map(({ alt }) => alt);
  for (const field of [title, text, html, markdown, excerpt, ...alts]) {
    const words = line(field).split(" ");
    for (let at = 0; at + 3 <= words.length; at++) {
      expect(said).not.toContain(words.slice(at, at + 3).join(" "));
    }
  }
  for (const tag of tags) expect(said).not.toContain(tag);
}

/** A request as text, as it is and with its encoding undone. */
function readable({ path, headers, body }: Received): string {
  const sent = `${path} ${JSON.stringify(headers)} ${body.toString()}`;
  const decoded = sent
    .replaceAll("+", " ")
    .replace(/(?:%[\da-f]{2})+/gi, (run) => decodeURIComponent(run));
  return `${sent} ${decoded}`;
}

/** Where a test platform also serves Masthead's own file. */
const MEDIA_PATH = "/masthead/m/1";

/** `true`, or the reason why this platform can't take it. */
type Sends = true | string;

/**
 * The tests every piece must pass: it sends the post once, whatever happens,
 * and claims "nothing was posted" only when that is certain. Call it inside a
 * `describe`.
 */
export function testsOfPublishing(piece: {
  /** Runs the action with a connection to this address. */
  publish: (address: string, input: PublishInput) => Promise<Published>;
  /** The one request that puts the post online. */
  isPost: (request: Received) => boolean;
  /** How the platform answers when all goes well. */
  reply: (request: Received) => Reply;
  /** What the action then returns. */
  published: Published;
  /** The body of a refusal, as this platform words it. */
  refusal: (reason: string) => unknown;
  /** The credentials that `publish` connects with. */
  secrets: string[];
  /** Whether the piece loads the files, or only passes their addresses on. */
  loadsMedia: boolean;
  /**
   * For a piece that only passes addresses on, and takes public ones only: the
   * address of the image, in place of the test platform's.
   */
  mediaAddress?: string;
  /** For a piece with a `lookUp`: with how many requests it looks. */
  lookUps?: number;
  /** Whether the alt text of an image reaches the platform. */
  sendsAlt: Sends;
  /** Whether the address of the original reaches the platform. */
  sendsCanonical: Sends;
}): void {
  /** Publishes once, with these answers in place of the usual ones. */
  async function attempt({
    toPost,
    afterPost,
    toMedia = { body: PNG },
    media = {},
  }: {
    toPost?: (request: Received) => Reply;
    afterPost?: Reply;
    toMedia?: Reply;
    media?: Partial<PublishInput["media"][number]>;
  }) {
    let posted = false;
    await using platform = await startPlatform((request) => {
      if (request.path === MEDIA_PATH) return toMedia;
      if (posted && afterPost) return afterPost;
      if (!piece.isPost(request)) return piece.reply(request);
      posted = true;
      const reply = (toPost ?? piece.reply)(request);
      if (reply === "hang") {
        setImmediate(() => vi.advanceTimersByTime(60 * 60_000));
      }
      return reply;
    });
    const url = piece.mediaAddress ?? `${platform.address}${MEDIA_PATH}`;
    const input = {
      ...WHOLE_INPUT,
      media: [{ ...WHOLE_INPUT.media[0], url, ...media }],
    };
    let result: Published | undefined;
    let error: Error | undefined;
    try {
      result = await piece.publish(platform.address, input);
    } catch (thrown) {
      error = thrown as Error;
      expectNoLeak(error.message, piece.secrets, input);
    }
    const requests = platform.requests.filter(
      ({ path }) => path !== MEDIA_PATH,
    );
    return {
      result,
      error,
      posts: requests.filter(piece.isPost).length,
      requests: requests.length,
      sent: requests.map(readable).join("\n"),
    };
  }

  /** A refusal in these words. */
  const refuse =
    (
      status: number,
      words: (request: Received) => string = () => "Not like this",
      headers: Record<string, string> = {},
    ) =>
    (request: Received): Reply => ({
      status,
      headers,
      json: piece.refusal(words(request)),
    });

  const quoteAll = ({ path, headers, body }: Received) =>
    `Bad: ${path} ${JSON.stringify(headers)} ${body.toString()}`;

  it("posts once and returns the live address", async () => {
    const { result, posts } = await attempt({});
    expect(result).toEqual(piece.published);
    expect(posts).toBe(1);
  });

  it.each<[string, string, Sends]>([
    ["alt text", WHOLE_INPUT.media[0].alt, piece.sendsAlt],
    ["canonical address", WHOLE_INPUT.canonicalUrl, piece.sendsCanonical],
  ])("sends the %s, or says why not", async (_, value, sends) => {
    const { sent } = await attempt({});
    if (sends === true) {
      expect(sent).toContain(value);
    } else {
      // The reason, for whoever reads the test.
      expect(sends).toMatch(/\w+ \w+/);
      expect(sent).not.toContain(value);
    }
  });

  it.each([400, 403, 404, 413, 422])(
    "says that it was refused, and why: %s",
    async (status) => {
      const { error, posts } = await attempt({ toPost: refuse(status) });
      expect(error?.name).toBe("PostRefused");
      expect(error?.message).toMatch(/It said: Not like this\.$/);
      expect(posts).toBe(1);
    },
  );

  const { text, title } = WHOLE_INPUT;
  it.each<[string, (request: Received) => string]>([
    ["the whole request", quoteAll],
    ["its headers", ({ headers }) => `Bad: ${JSON.stringify(headers)}`],
    ["the text", () => `Bad: ${text}`],
    ["the text on one line", () => `Bad: ${text.replaceAll("\n", " ")}`],
    ["the text in an address", () => `Bad: ${encodeURIComponent(text)}`],
    ["some of the text", () => "Bad: sold To Acme"],
    ["the title", () => `Bad: ${title}`],
    ["a tag", () => `Bad: ${WHOLE_INPUT.tags[0]}`],
    ["the credentials", () => `Bad: ${piece.secrets.join(" and ")}`],
  ])("keeps to itself what the platform quotes: %s", async (_, words) => {
    // `attempt` looks for leaks.
    const { error, posts } = await attempt({ toPost: refuse(422, words) });
    expect(error?.name).toBe("PostRefused");
    expect(posts).toBe(1);
  });

  it("says that the sign-in has expired: 401", async () => {
    const { error, posts } = await attempt({ toPost: refuse(401, quoteAll) });
    expect(error?.name).toBe("SignInExpired");
    expect(posts).toBe(1);
  });

  it.each([
    [{ "retry-after": "30" }, /retry after 30 s$/],
    [{}, /retry after \d+ s$/],
  ])("says when to try again: 429 with %o", async (headers, end) => {
    const { error, posts } = await attempt({
      toPost: refuse(429, quoteAll, headers),
    });
    expect(error?.name).toBe("RateLimited");
    expect(error?.message).toMatch(end);
    expect(posts).toBe(1);
  });

  it.each([301, 302, 303, 307, 308])(
    "follows no redirect: %s",
    async (status) => {
      const headers = { location: "https://example.com/elsewhere" };
      const { error, posts } = await attempt({
        toPost: () => ({ status, headers }),
      });
      expect(error?.message).toMatch(/Check the address/);
      // After a 302 or 303 the post may be there.
      const mayBeThere = status === 302 || status === 303;
      expect(isCertain(error)).toBe(!mayBeThere);
      expect(posts).toBe(1);
    },
  );

  it.each<[string, Reply]>([
    ["500", { status: 500, body: "Oh no" }],
    ["503", { status: 503, json: { error: "Later" } }],
    ["a timeout", "hang"],
    ["a dropped connection", "drop"],
    ["half an answer", "cut"],
  ])("doesn't know after %s", async (_, reply) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const { error, posts } = await attempt({ toPost: () => reply });
      expect(error).toBeInstanceOf(Error);
      expect(isCertain(error)).toBe(false);
      expect(posts).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each<[string, Reply]>([
    ["a page", { body: "<p>Thanks</p>" }],
    ["nothing", { status: 204 }],
    ["null", { json: null }],
    ["an empty object", { json: {} }],
    ["a list", { json: [] }],
  ])("never says refused once it was accepted with %s", async (_, reply) => {
    const { error, posts } = await attempt({ toPost: () => reply });
    expect(isCertain(error)).toBe(false);
    expect(posts).toBe(1);
  });

  it.each([400, 401, 404, 429, 500])(
    "never says refused for a %s after the post",
    async (status) => {
      const { error, posts } = await attempt({ afterPost: { status } });
      expect(isCertain(error)).toBe(false);
      expect(posts).toBe(1);
    },
  );

  if (!piece.loadsMedia) return;

  it.each<[string, Parameters<typeof attempt>[0]]>([
    ["is too big", { media: { bytes: 10 ** 10 } }],
    ["is of another size than it claims", { media: { bytes: 5 } }],
    [
      "is of another type than it claims",
      { toMedia: { body: JPEG }, media: { bytes: JPEG.length } },
    ],
    ["isn't there", { toMedia: { status: 404 } }],
    ["can't be reached", { toMedia: "drop" }],
  ])("sends nothing at all when a file %s", async (_, answers) => {
    const { error, requests } = await attempt(answers);
    expect(error?.name).toBe("PostRefused");
    expect(requests).toBe(piece.lookUps ?? 0);
  });
}

/**
 * The tests every connection must pass: checking it posts nothing, and neither
 * the person nor the engine's log gets to see a credential.
 */
export function testsOfConnection(piece: {
  /** The `auth` of the piece. */
  auth: {
    validate?: (given: never) => Promise<{ valid: boolean; error?: string }>;
    getConnectionIdentifier?: (given: never) => Promise<string | undefined>;
  };
  /** What a person enters for a platform at this address. */
  fields: (address: string) => Record<string, unknown>;
  isPost: (request: Received) => boolean;
  /** How the platform answers when all goes well. */
  reply: (request: Received) => Reply;
  refusal: (reason: string) => unknown;
  secrets: string[];
  /** The account's name, for a platform at this address. */
  account: (address: string) => string;
}): void {
  async function check(reply: (request: Received) => Reply) {
    await using platform = await startPlatform((request) => {
      const answer = reply(request);
      if (answer === "hang") {
        setImmediate(() => vi.advanceTimersByTime(60 * 60_000));
      }
      return answer;
    });
    const given = { auth: piece.fields(platform.address) } as never;
    const result = await piece.auth.validate?.(given);
    const name = await piece.auth.getConnectionIdentifier?.(given);
    expect(platform.requests.filter(piece.isPost)).toEqual([]);
    expectNoLeak(`${result?.error} ${name}`, piece.secrets);
    return { result, name, address: platform.address };
  }

  it("passes, and has the account's name", async () => {
    const { result, name, address } = await check(piece.reply);
    expect(result).toEqual({ valid: true });
    expect(name).toBe(piece.account(address));
  });

  it.each([302, 400, 401, 403, 404, 422, 429, 500])(
    "says what is wrong, without the credentials: %s",
    async (status) => {
      const { result } = await check(({ path, headers }) => ({
        status,
        json: piece.refusal(
          `Bad: ${piece.secrets.join(" ")} ${path} ${JSON.stringify(headers)}`,
        ),
      }));
      expect(result?.valid).toBe(false);
      expect(result?.error).toMatch(/^[A-Z].{10}/);
    },
  );

  it.each(["hang", "drop"] as const)(
    "says that there is no answer: %s",
    async (reply) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const { result } = await check(() => reply);
        expect(result?.valid).toBe(false);
        expect(result?.error).toMatch(/try again later/);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("says that nobody listens at the address", async () => {
    const { address, [Symbol.asyncDispose]: stop } = await startPlatform(
      () => ({}),
    );
    await stop();
    const auth = piece.fields(address);
    const result = await piece.auth.validate?.({ auth } as never);
    expect(result?.valid).toBe(false);
    expect(result?.error).toMatch(/can't be reached/);
  });
}
