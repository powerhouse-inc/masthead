/**
 * How a piece talks to its platform. Each call sends one request and never
 * repeats it. Node's `fetch` isn't used, because it sends a POST a second time
 * when the server answers 421.
 */
import http, {
  type IncomingHttpHeaders,
  type IncomingMessage,
} from "node:http";
import https from "node:https";
import { PostRefused, RateLimited, SignInExpired } from "./errors.js";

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
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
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
export class TooLarge extends Error {
  override name = "TooLarge";
}

/** Why there is no answer. It never says whether the request arrived. */
class NoAnswer extends Error {
  override name = "NoAnswer";
}

function brokenOff({ hostname }: URL, error: unknown): Error {
  if (error instanceof TooLarge || error instanceof NoAnswer) return error;
  const { code, message } = error as NodeJS.ErrnoException;
  return new NoAnswer(
    code === "EGRESS_DENIED"
      ? `Masthead may not connect to ${hostname}, because it is a private address. Use a public one.`
      : `The connection to ${hostname} failed (${code ?? message}).`,
  );
}

async function read(
  incoming: IncomingMessage,
  maxBytes: number,
): Promise<Buffer<ArrayBuffer>> {
  const tooLarge = () =>
    new TooLarge(`The answer has more than ${maxBytes / MEGABYTE} MB.`);
  if (Number(incoming.headers["content-length"]) > maxBytes) throw tooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of incoming as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** One request, for `request` and `fetchMedia`. Pieces use those. */
export function send(
  url: URL,
  options: {
    method: string;
    headers?: Record<string, string>;
    body?: Uint8Array;
    timeoutMs: number;
    maxBytes: number;
  },
): Promise<{
  status: number;
  headers: IncomingHttpHeaders;
  bytes: Buffer<ArrayBuffer>;
}> {
  const { method, headers, body, timeoutMs, maxBytes } = options;
  return new Promise((resolve, reject) => {
    const { request: open } = url.protocol === "https:" ? https : http;
    // A connection of its own: one kept open from before may be dead.
    const outgoing = open(url, { method, headers, agent: false });
    const end = () => {
      clearTimeout(timer);
      outgoing.destroy();
    };
    const fail = (error: unknown) => {
      reject(brokenOff(url, error));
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
      read(incoming, maxBytes).then((bytes) => {
        const { statusCode = 0 } = incoming;
        resolve({ status: statusCode, headers: incoming.headers, bytes });
        end();
      }, fail);
    });
    outgoing.end(body);
  });
}

const ON_THIS_COMPUTER = /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/;

/** `https`, or `http` on this computer, for development. */
const isSafe = ({ protocol, hostname }: URL) =>
  protocol === "https:" ||
  (protocol === "http:" && ON_THIS_COMPUTER.test(hostname));

/**
 * The address a person typed into a connection, with or without `https://`.
 * Refuses anything else, before a request is sent.
 */
export function typedAddress(typed: string): URL {
  const text = typed.trim();
  const url = URL.parse(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
  if (!url || !isSafe(url)) {
    throw new PostRefused("Enter an address that starts with https://.");
  }
  return url;
}

/** A platform's live address, or null for anything that isn't one. */
export function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return URL.parse(value)?.protocol === "https:" ? value : null;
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
  const { method, json, form, body, timeoutMs = 30_000 } = options;
  const url = new URL(options.url);
  if (!isSafe(url)) {
    throw new PostRefused("The address must start with https://.");
  }
  const content = json === undefined ? (form ?? body) : JSON.stringify(json);
  // `Response` works out the bytes and the type of a form.
  const encoded = content === undefined ? undefined : new Response(content);
  const type =
    json === undefined
      ? encoded?.headers.get("content-type")
      : "application/json";
  const { status, headers, bytes } = await send(url, {
    method,
    headers: {
      accept: "application/json",
      "accept-encoding": "identity",
      "user-agent": "Masthead",
      ...(type ? { "content-type": type } : {}),
      ...options.headers,
    },
    body: encoded && new Uint8Array(await encoded.arrayBuffer()),
    timeoutMs,
    maxBytes: 5 * MEGABYTE,
  });
  const text = bytes.toString();
  return { status, headers, text, json: parse(text) };
}

/** How to read a platform's refusals. */
export interface PlatformAnswers {
  /** As people know it. */
  name: string;
  /** Where its reason stands in an answer. Anything but text is left out. */
  reason: (answer: Answer) => unknown;
  /** Seconds to wait after a 429, if it isn't in `Retry-After`. */
  retryAfter?: (answer: Answer) => number | undefined;
  /**
   * For an answer that says no although the post may be online, such as "you
   * have posted this already".
   */
  mayBeOnline?: (answer: Answer) => boolean;
}

/** Without tags and line breaks, and with a full stop. */
function sentence(reason: unknown): string {
  if (typeof reason !== "string") return "";
  const text = reason
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text === "" || /[.!?…]$/.test(text) ? text : `${text}.`;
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

  if (status >= 300 && status < 400 && status !== 304) {
    const to = URL.parse(answer.headers.location ?? "")?.origin;
    const where = to ? `to ${to}` : "to another address";
    const hint = "Check the address in the connection.";
    if (MOVED.has(status)) {
      throw new PostRefused(`${name} has moved ${where}. ${hint}`);
    }
    // Many servers take a POST and answer it with a 302 or 303.
    throw new Error(
      `${name} sent Masthead on ${where} (status ${status}). ${hint}`,
    );
  }

  const why = sentence(platform.reason(answer));
  if (platform.mayBeOnline?.(answer)) {
    throw new Error(`${name} refused this, but the post may be online: ${why}`);
  }
  if (REFUSED.has(status)) {
    throw new PostRefused(
      why
        ? `${name} refused this: ${why}`
        : `${name} refused this without giving a reason (status ${status}).`,
    );
  }
  if (status === 401) {
    throw new SignInExpired(
      `${name} doesn't accept this sign-in${why ? `: ${why}` : "."} Renew it and connect again.`,
    );
  }
  if (status === 429) {
    throw new RateLimited(
      `${name} wants fewer requests.`,
      platform.retryAfter?.(answer) ?? retryAfterHeader(answer),
    );
  }
  throw new Error(`${name} answered with status ${status}.`);
}
