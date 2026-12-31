/**
 * How a piece talks to its platform. Each call sends one request and never
 * repeats it. Node's `fetch` isn't used, because it sends a POST a second time
 * when the server answers 421.
 */
import { randomUUID } from "node:crypto";
import http, {
  type IncomingHttpHeaders,
  type IncomingMessage,
} from "node:http";
import https from "node:https";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import {
  PieceError,
  PostRefused,
  RateLimited,
  SignInExpired,
  Unclear,
} from "./errors.js";

const MEGABYTE = 1024 * 1024;

export interface Answer {
  status: number;
  /** By their lower-case names. */
  headers: IncomingHttpHeaders;
  /** Undefined if the answer isn't JSON. */
  json: unknown;
  text: string;
}

export type RequestOptions = {
  method: "HEAD" | "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string | URL;
  headers?: Record<string, string>;
  /** For the whole call, from connecting to the end of the answer. */
  timeoutMs?: number;
} & (
  | { json?: unknown; form?: never; body?: never }
  | { form: FormData | URLSearchParams; json?: never; body?: never }
  | {
      body: string | Uint8Array<ArrayBuffer> | Blob;
      json?: never;
      form?: never;
    }
);

/** Thrown when an answer is larger than allowed. */
export class TooLarge extends PieceError {
  override name = "TooLarge";
}

/** There is no answer, and nobody knows whether the request arrived. */
class NoAnswer extends PieceError {
  override name = "NoAnswer";
}

/** Nobody listens there, nobody has that name, or the engine forbids it. */
const NEVER_SENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EGRESS_DENIED"]);

/** What a failed connection means, for the request it was made for. */
function broken({ hostname }: URL, connected: boolean, error: unknown): Error {
  if (error instanceof PieceError) return error;
  const { code = "no code" } = error as NodeJS.ErrnoException;
  if (connected || !NEVER_SENT.has(code)) {
    return new NoAnswer(`The connection to ${hostname} failed (${code}).`);
  }
  return new PostRefused(
    code === "EGRESS_DENIED"
      ? `Masthead may not connect to ${hostname}, because it is a private address. Nothing was posted. Use a public address.`
      : `${hostname} can't be reached (${code}), so nothing was posted. Check the address, or try again later.`,
  );
}

async function read(
  incoming: IncomingMessage,
  maxBytes: number,
): Promise<Blob> {
  const tooLarge = () =>
    new TooLarge(`The answer has more than ${maxBytes / MEGABYTE} MB.`);
  if (Number(incoming.headers["content-length"]) > maxBytes) throw tooLarge();
  const chunks: Buffer<ArrayBuffer>[] = [];
  let size = 0;
  for await (const chunk of incoming as AsyncIterable<Buffer<ArrayBuffer>>) {
    size += chunk.length;
    if (size > maxBytes) throw tooLarge();
    chunks.push(chunk);
  }
  return new Blob(chunks);
}

/** One request, for `request` and `fetchMedia`. Pieces use those. */
export function send(
  url: URL,
  options: {
    method: string;
    headers?: Record<string, string>;
    body?: Blob;
    timeoutMs: number;
    maxBytes: number;
  },
): Promise<{
  status: number;
  headers: IncomingHttpHeaders;
  content: Blob;
}> {
  const { method, headers, body, timeoutMs, maxBytes } = options;
  return new Promise((resolve, reject) => {
    const { request: open } = url.protocol === "https:" ? https : http;
    // A connection of its own: one kept open from before may be dead.
    const outgoing = open(url, { method, headers, agent: false });
    let connected = false;
    outgoing.on("socket", (socket) => {
      socket.once("connect", () => {
        connected = true;
      });
    });
    const end = () => {
      clearTimeout(timer);
      outgoing.destroy();
    };
    const fail = (error: unknown) => {
      reject(broken(url, connected, error));
      end();
    };
    const timer = setTimeout(() => {
      const seconds = Math.round(timeoutMs / 1000);
      fail(
        new NoAnswer(
          `${url.hostname} didn't answer within ${seconds} seconds.`,
        ),
      );
    }, timeoutMs);
    outgoing.on("error", fail);
    outgoing.on("response", (incoming) => {
      read(incoming, maxBytes).then((content) => {
        const { statusCode = 0 } = incoming;
        resolve({ status: statusCode, headers: incoming.headers, content });
        end();
      }, fail);
    });
    if (!body) {
      outgoing.end();
      return;
    }
    outgoing.setHeader("Content-Length", body.size);
    // Its failures arrive as `outgoing`'s "error" too.
    const bytes = Readable.fromWeb(body.stream() as ReadableStream);
    pipeline(bytes, outgoing).catch(() => {});
  });
}

const ON_THIS_COMPUTER = /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/;

/** `https`, or `http` on this computer, for development. */
const isSafe = ({ protocol, hostname }: URL) =>
  protocol === "https:" ||
  (protocol === "http:" && ON_THIS_COMPUTER.test(hostname));

/**
 * The address a person typed into a connection, with its path. It must start
 * with `https://`: without that, a secret address isn't recognized as one and
 * could be shown. Refuses anything else before a request is sent.
 */
export function typedAddress(typed: string): URL {
  const text = typed.trim();
  const url = /^https?:\/\//i.test(text) ? URL.parse(text) : null;
  if (!url || !isSafe(url)) {
    throw new PostRefused("Enter an address that starts with https://.");
  }
  return url;
}

/**
 * The server of a public platform such as Mastodon, whatever page of it was
 * typed, with or without `https://`. It has no path, so it holds no secret one.
 */
export function serverAddress(typed: string): string {
  const text = typed.trim();
  return typedAddress(text.includes("://") ? text : `https://${text}`).origin;
}

/** Names that only a home or an office network knows. */
const LOCAL_NAME =
  /(?:^|\.)(?:localhost|localdomain|local|internal|intranet|lan|home|corp|box|home\.arpa)$/;

/**
 * The live address a platform gives, or null if people shouldn't be sent there:
 * the link goes into teasers without another approval. An IP address is never
 * the address of a post, so all of them are left out.
 */
export function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2000) return null;
  const text = value.trim();
  if (/[\s\p{Cc}\p{Cf}]/u.test(text)) return null;
  const url = URL.parse(text);
  if (url?.protocol !== "https:" || url.username || url.password) return null;
  const host = url.hostname.replace(/\.$/, "");
  const isAddress = host.startsWith("[") || /^[\d.]+$/.test(host);
  if (isAddress || !host.includes(".") || LOCAL_NAME.test(host)) return null;
  return url.href;
}

const LINE_BREAK = /\r\n|\r|\n/g;

/**
 * A form with files as one body. It refers to the files instead of copying
 * them, as `new Response(form)` does: a video can have 100 MB.
 */
function multipart(form: FormData): Blob {
  const boundary = `masthead-${randomUUID()}`;
  const quoted = (text: string) =>
    text.replace(LINE_BREAK, "%0D%0A").replaceAll('"', "%22");
  const parts: BlobPart[] = [];
  for (const [name, value] of form) {
    parts.push(
      `--${boundary}\r\nContent-Disposition: form-data; name="${quoted(name)}"`,
    );
    if (typeof value === "string") {
      parts.push(`\r\n\r\n${value.replace(LINE_BREAK, "\r\n")}\r\n`);
    } else {
      const type = value.type || "application/octet-stream";
      parts.push(
        `; filename="${quoted(value.name)}"\r\nContent-Type: ${type}\r\n\r\n`,
        value,
        "\r\n",
      );
    }
  }
  parts.push(`--${boundary}--\r\n`);
  return new Blob(parts, { type: `multipart/form-data; boundary=${boundary}` });
}

function bodyOf({ json, form, body }: RequestOptions): Blob | undefined {
  if (json !== undefined) {
    return new Blob([JSON.stringify(json)], { type: "application/json" });
  }
  if (form instanceof FormData) return multipart(form);
  if (form) {
    const type = "application/x-www-form-urlencoded";
    return new Blob([form.toString()], { type });
  }
  return body === undefined || body instanceof Blob ? body : new Blob([body]);
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Sends one request and returns whatever the platform answers; `checkAnswer`
 * sorts it. It follows no redirect. A timeout, a dropped connection or an
 * answer over 5 MB throws, and then nobody knows whether the request counted.
 */
export async function request(options: RequestOptions): Promise<Answer> {
  const { method, timeoutMs = 30_000 } = options;
  const url = new URL(options.url);
  if (!isSafe(url)) {
    throw new PostRefused("The address must start with https://.");
  }
  const body = bodyOf(options);
  const { status, headers, content } = await send(url, {
    method,
    headers: {
      accept: "application/json",
      "accept-encoding": "identity",
      "user-agent": "Masthead",
      ...(body?.type ? { "content-type": body.type } : {}),
      ...options.headers,
    },
    body,
    timeoutMs,
    maxBytes: 5 * MEGABYTE,
  });
  const text = await content.text();
  return { status, headers, text, json: parse(text) };
}

/** How to read a platform's refusals. */
export interface PlatformAnswers {
  /** As people know it. */
  name: string;
  /**
   * Where its reason stands in an answer. People see it unless it quotes the
   * post. Anything but text is left out.
   */
  reason: (answer: Answer) => unknown;
  /** What to do after a 401. By default: renew the sign-in and connect again. */
  signInAdvice?: string;
  /** Seconds to wait after a 429, if it isn't in `Retry-After`. */
  retryAfter?: (answer: Answer) => number | undefined;
  /**
   * For an answer that says no although the post may be online, such as "you
   * have posted this already".
   */
  mayBeOnline?: (answer: Answer) => boolean;
}

/** The seconds of `Retry-After`, which is a number or a date. */
function retryAfterHeader({ headers }: Answer): number | undefined {
  const value = headers["retry-after"];
  if (!value) return undefined;
  const seconds = Number(value);
  if (!Number.isNaN(seconds)) return seconds;
  const wait = (Date.parse(value) - Date.now()) / 1000;
  return Number.isNaN(wait) ? undefined : wait;
}

const REFUSED = new Set([400, 403, 404, 413, 422]);
/** The address itself is wrong, and the request wasn't handled. */
const MOVED = new Set([301, 307, 308]);

/**
 * Returns if the platform accepted the request. Otherwise it throws the right
 * error: one of the three names if the platform said no, or a plain one if
 * nobody can tell, as with a 500.
 */
export function checkAnswer(answer: Answer, platform: PlatformAnswers): void {
  const { status } = answer;
  const { name } = platform;
  if (status >= 200 && status < 300) return;
  // For the log only: people read what it means for their post.
  console.error(`[masthead] ${name} answered with status ${status}.`);

  if (status >= 300 && status < 400 && status !== 304) {
    const to = URL.parse(answer.headers.location ?? "")?.origin;
    const where = to ? `to ${to}` : "to another address";
    const hint = "Check the address in the connection.";
    if (MOVED.has(status)) {
      throw new PostRefused(`${name} has moved ${where}. ${hint}`);
    }
    // Many servers take a POST and answer it with a 302 or 303.
    throw new Unclear(`${name} sent Masthead on ${where}. ${hint}`);
  }

  const reason = platform.reason(answer);
  const said = typeof reason === "string" ? reason : "";
  if (platform.mayBeOnline?.(answer)) {
    throw new Unclear(
      `${name} refused this, but the post may be online.`,
      said,
    );
  }
  if (REFUSED.has(status)) {
    throw new PostRefused(`${name} refused this.`, said);
  }
  if (status === 401) {
    const { signInAdvice = "Renew it and connect again." } = platform;
    throw new SignInExpired(
      `${name} doesn't accept this sign-in. ${signInAdvice}`,
      said,
    );
  }
  if (status === 429) {
    throw new RateLimited(
      `${name} wants fewer requests.`,
      platform.retryAfter?.(answer) ?? retryAfterHeader(answer),
    );
  }
  throw new Unclear(`Something went wrong at ${name}.`);
}
