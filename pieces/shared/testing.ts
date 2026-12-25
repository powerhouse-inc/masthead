/**
 * For the tests of the pieces: a server that plays the platform, and the tests
 * that every piece must pass. Never import this from a piece.
 */
import { createServer, type IncomingHttpHeaders } from "node:http";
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
  text: "The unpublished words.\nWith a second line: https://example.com/main",
  html: "<p>The unpublished words in HTML.</p>",
  markdown: "The **unpublished** words in Markdown.",
  excerpt: "A summary nobody should quote",
  tags: ["one", "two"],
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
};

/** Runs a piece's action as the engine does, with the fields of its `auth`. */
export function runPublish(
  action: { run: (context: never) => Promise<unknown> },
  fields: Record<string, unknown>,
  input: PublishInput,
): Promise<Published> {
  const context = {
    ...createMockActionContext({ propsValue: { ...input } }),
    auth: { type: AppConnectionType.CUSTOM_AUTH, props: fields },
  };
  return action.run(context as never) as Promise<Published>;
}

/** Where a test platform also serves Masthead's own file. */
const MEDIA_PATH = "/masthead/m/1";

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
    const url = `${platform.address}${MEDIA_PATH}`;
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
      const { title, text, html, markdown, excerpt } = input;
      const lines = [title, ...text.split("\n"), html, markdown, excerpt];
      for (const hidden of [...piece.secrets, ...lines, input.media[0].alt]) {
        expect(error.message).not.toContain(hidden);
      }
    }
    const toPlatform = platform.requests.filter(
      ({ path }) => path !== MEDIA_PATH,
    );
    const posts = toPlatform.filter(piece.isPost).length;
    return { result, error, posts, requests: toPlatform.length };
  }

  /** A refusal that quotes all it was sent, headers included. */
  const refuse =
    (status: number, headers: Record<string, string> = {}) =>
    (request: Received): Reply => {
      const quote = `${JSON.stringify(request.headers)} ${request.body.toString()}`;
      return {
        status,
        headers,
        json: piece.refusal(`Not like this: ${quote}`),
      };
    };

  it("posts once and returns the live address", async () => {
    const { result, posts } = await attempt({});
    expect(result).toEqual(piece.published);
    expect(posts).toBe(1);
  });

  it.each([400, 403, 404, 413, 422])(
    "says that it was refused, and why: %s",
    async (status) => {
      const { error, posts } = await attempt({ toPost: refuse(status) });
      expect(error?.name).toBe("PostRefused");
      expect(error?.message).toContain("Not like this");
      expect(posts).toBe(1);
    },
  );

  it("says that the sign-in has expired: 401", async () => {
    const { error, posts } = await attempt({ toPost: refuse(401) });
    expect(error?.name).toBe("SignInExpired");
    expect(posts).toBe(1);
  });

  it.each([
    [{ "retry-after": "30" }, /retry after 30 s$/],
    [{}, /retry after \d+ s$/],
  ])("says when to try again: 429 with %o", async (headers, end) => {
    const { error, posts } = await attempt({
      toPost: refuse(429, headers),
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
    ["is of another type than it claims", { toMedia: { body: JPEG } }],
    ["isn't there", { toMedia: { status: 404 } }],
    ["can't be reached", { toMedia: "drop" }],
  ])("sends nothing at all when a file %s", async (_, answers) => {
    const { error, requests } = await attempt(answers);
    expect(error?.name).toBe("PostRefused");
    expect(requests).toBe(0);
  });
}
