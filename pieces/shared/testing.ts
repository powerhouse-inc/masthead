/**
 * For the tests of the pieces: a server that plays the platform, and the tests
 * that every piece must pass. Never import this from a piece.
 */
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import type { PublishInput } from "../../integrations/types.js";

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
