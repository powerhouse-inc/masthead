/**
 * Fetching an address that somebody pasted, such as the link of a post, or
 * sending something there. For the server only.
 *
 * Whoever pastes an address chooses where the Switchboard connects to, and that
 * can be a service that only its own network reaches. So a name is looked up
 * once, all it leads to is checked, and the connection goes to exactly that.
 */
import { lookup } from "node:dns";
import type { IncomingMessage } from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

/** The address can't be fetched. The message is for whoever pasted it. */
export class UnsafeAddress extends Error {
  override name = "UnsafeAddress";
}

/** What the server sends is longer than whoever asked wants to read. */
export class TooLong extends UnsafeAddress {
  override name = "TooLong";
}

/** The server answered with something that isn't a page. */
export class OddAnswer extends Error {
  override name = "OddAnswer";
}

// ── which addresses are public ────────────────────────────────────────────

/** https://www.iana.org/assignments/iana-ipv4-special-registry */
const PRIVATE_V4 = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.88.99.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/3",
];

/** All public ones so far. Everything else is local, reserved or a wrapper. */
const PUBLIC_V6 = "2000::/3";

/**
 * https://www.iana.org/assignments/iana-ipv6-special-registry. The first and
 * the third have an IPv4 address inside, which can be any.
 */
const PRIVATE_V6 = ["2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20"];

function listOf(ranges: string[]): BlockList {
  const list = new BlockList();
  for (const range of ranges) {
    const [network, prefix] = range.split("/");
    list.addSubnet(
      network,
      Number(prefix),
      network.includes(":") ? "ipv6" : "ipv4",
    );
  }
  return list;
}

const privateV4 = listOf(PRIVATE_V4);
const publicV6 = listOf([PUBLIC_V6]);
const privateV6 = listOf(PRIVATE_V6);

/** Whether an IP address can be reached, and is meant to be, by everybody. */
export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !privateV4.check(address, "ipv4");
    case 6:
      return (
        publicV6.check(address, "ipv6") && !privateV6.check(address, "ipv6")
      );
    default:
      return false;
  }
}

// ── the request ───────────────────────────────────────────────────────────

const isPrivate = (host: string) =>
  new UnsafeAddress(
    `${host} is a private address, so Masthead doesn't open it. Paste the public address.`,
  );

/** Looks a name up for the connection, which then uses nothing else. */
const checkedLookup =
  (allowPrivate: boolean): LookupFunction =>
  (name, options, done) => {
    lookup(name, { ...options, all: true }, (error, found) => {
      if (error?.code === "ENOTFOUND") {
        done(
          new UnsafeAddress(`${name} can't be found. Check the address.`),
          "",
        );
        return;
      }
      if (error || found.length === 0) {
        // Such as EAI_AGAIN: nobody can say right now whether there is one.
        done(error ?? new Error(`${name} has no address right now`), "");
        return;
      }
      if (
        !allowPrivate &&
        !found.every((one) => isPublicAddress(one.address))
      ) {
        done(isPrivate(name), "");
        return;
      }
      if (options.all) done(null, found);
      else done(null, found[0].address, found[0].family);
    });
  };

function checkedUrl(typed: string | URL, allowPrivate: boolean): URL {
  const url = URL.parse(String(typed));
  if (url?.protocol !== "https:") {
    throw new UnsafeAddress("Paste an address that starts with https://.");
  }
  if (url.username || url.password) {
    throw new UnsafeAddress(
      "The address contains a user name or password. Take it out and try again.",
    );
  }
  // An address in place of a name is never looked up.
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!allowPrivate && isIP(host) && !isPublicAddress(host)) {
    throw isPrivate(url.hostname);
  }
  return url;
}

const MEGABYTE = 1024 * 1024;
/** So much is read, unless the caller sets another limit. */
const MAX_BYTES = 5 * MEGABYTE;

/** Statuses whose answer has no text, which `Response` insists on. */
const WITHOUT_TEXT = new Set([204, 205, 304]);

async function* limited(incoming: IncomingMessage, maxBytes: number) {
  const { socket } = incoming;
  let size = 0;
  for await (const chunk of incoming as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBytes) {
      throw new TooLong(
        `The page is too long: Masthead reads up to ${maxBytes / MEGABYTE} MB.`,
      );
    }
    yield chunk;
  }
  // Without a length, a deadline or a lost connection looks like the end.
  if (!incoming.complete || socket.errored) {
    throw new OddAnswer("The page broke off before its end. Try again.", {
      cause: socket.errored,
    });
  }
}

/** How long an answer is kept that nobody reads, or reads no further. */
const UNREAD_MS = 2000;

/** The text of an answer, which holds its connection only while it is read. */
function textOf(
  incoming: IncomingMessage,
  maxBytes: number,
): ReadableStream<Uint8Array> {
  const parts = limited(incoming, maxBytes);
  const { socket } = incoming;
  let timer: NodeJS.Timeout;
  const waitForReader = () => {
    // What has arrived whole can still be read without the connection.
    const letGo = () => (incoming.complete ? socket : incoming).destroy();
    timer = setTimeout(letGo, UNREAD_MS).unref();
  };
  waitForReader();
  return new ReadableStream(
    {
      async pull(controller) {
        clearTimeout(timer);
        const { done, value } = await parts.next();
        if (done) {
          controller.close();
          return;
        }
        controller.enqueue(value);
        waitForReader();
      },
      cancel() {
        clearTimeout(timer);
        incoming.destroy();
      },
    },
    // Nothing is taken from the server before somebody asks for it.
    { highWaterMark: 0 },
  );
}

/** Throws where `Response` would, too: servers make statuses up, such as 999. */
function responseOf(
  incoming: IncomingMessage,
  isHead: boolean,
  maxBytes: number,
): Response {
  const { statusCode: status = 0, rawHeaders } = incoming;
  if (status < 200 || status > 599) {
    throw new OddAnswer(
      `The server didn't send the page. It answered with status ${status}, which doesn't exist.`,
    );
  }
  const headers = new Headers();
  for (let at = 0; at < rawHeaders.length; at += 2) {
    headers.append(rawHeaders[at], rawHeaders[at + 1]);
  }
  if (isHead || WITHOUT_TEXT.has(status)) {
    // A server can send some all the same, and without an end.
    incoming.destroy();
    return new Response(null, { status, headers });
  }
  return new Response(textOf(incoming, maxBytes), { status, headers });
}

/** How long a whole request may take, unless the caller sets a signal. */
const PATIENCE_MS = 15_000;

/**
 * Fetches an https address on a public server, once. A redirect comes back as
 * it is: whoever follows it calls this again. Throws `UnsafeAddress`, with a
 * reason for people, if the address can't be used or there is no such name, `OddAnswer` if what the
 * server sends isn't a page, and another error if it doesn't answer. Reading the
 * text throws as well if it breaks off.
 *
 * Read the text at once, or cancel it: after two seconds in which nobody reads,
 * the rest of it is gone.
 *
 * `allowPrivate` is for development, where Masthead's own address is private.
 */
export function safeFetch(
  address: string | URL,
  {
    method = "GET",
    body,
    headers = {},
    signal = AbortSignal.timeout(PATIENCE_MS),
    maxBytes = MAX_BYTES,
  }: {
    method?: "GET" | "HEAD" | "POST";
    /** For a POST, sent as it is. */
    body?: string;
    headers?: Record<string, string>;
    signal?: AbortSignal;
    /** Reading more than that of the text throws `TooLong`. */
    maxBytes?: number;
  } = {},
  { allowPrivate = false }: { allowPrivate?: boolean } = {},
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const request = https.request(checkedUrl(address, allowPrivate), {
      method,
      headers: {
        accept: "*/*",
        "accept-encoding": "identity",
        "user-agent": "Masthead",
        ...(body !== undefined && {
          "content-length": String(Buffer.byteLength(body)),
        }),
        ...headers,
      },
      // No connection that was opened for another request, and to who knows where.
      agent: false,
      lookup: checkedLookup(allowPrivate),
      signal,
    });
    request.on("error", reject);
    // Such as after a 101, which Node drops without an error.
    request.on("close", () =>
      reject(new OddAnswer("The server closed the connection without a page.")),
    );
    // What is thrown in here would reach nobody and stop the Switchboard.
    request.on("response", (incoming) => {
      try {
        resolve(responseOf(incoming, method === "HEAD", maxBytes));
      } catch (error) {
        reject(
          error instanceof OddAnswer
            ? error
            : new OddAnswer("The server's answer can't be read.", {
                cause: error,
              }),
        );
        incoming.destroy();
      }
    });
    request.end(body);
  });
}
