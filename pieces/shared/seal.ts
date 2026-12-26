/**
 * Masthead's seal on a post. The same key signs it in the API and checks it in
 * the piece, so a post goes out only the way Masthead decided.
 *
 * Whoever may read a workflow may start it, and a stranger can start one of
 * theirs that names a connection of ours. They never see the connection's
 * secrets, but they could send a post that nobody approved. The seal stops
 * that: without the connection's key, which only Masthead holds, no HMAC fits.
 *
 * This file is shared, so nothing here knows the piece framework or the API:
 * only `node:crypto`. The key reaches the piece as a secret of its connection.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { PublishInput } from "../../integrations/types.js";

/** The name of the connection secret that holds a channel's key. */
export const SEAL_KEY = "mastheadSeal";

/**
 * How long a run may wait in the engine between its start and its step. The
 * workflows of the channels say the same.
 */
export const LONGEST_WAIT_SECONDS = 3600;

/** For what comes before and after that wait, such as a new worker. */
const A_LITTLE_MORE_SECONDS = 5 * 60;

/**
 * How long a seal is good for: until every run that the engine still starts has
 * begun. A copy of a run can't be sent later than this.
 *
 * Until then a copy that somebody else starts does go out a second time: it is
 * no repeat, so the piece doesn't look for the first one. Nobody can make a
 * copy, because nobody but Masthead can read a run or the workflow.
 */
export const SEAL_VALID_MS =
  (LONGEST_WAIT_SECONDS + A_LITTLE_MORE_SECONDS) * 1000;

const text = (value: unknown) => (typeof value === "string" ? value : "");
const list = (value: unknown): unknown[] =>
  Array.isArray(value) ? (value as unknown[]) : [];
const address = (value: unknown) =>
  typeof value === "string" && value !== "" ? value : null;
const number = (value: unknown) => (typeof value === "number" ? value : null);
const isTrue = (value: unknown) => value === true || value === "true";

/** How each part of a value is read. A part that isn't here isn't sealed. */
type Reading<T> = Record<keyof T, (value: unknown) => unknown>;

function read<T>(reading: Reading<T>, value: unknown): Record<string, unknown> {
  const parts = Object(value) as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries<(part: unknown) => unknown>(reading).map(
      ([name, readIt]) => [name, readIt(parts[name])],
    ),
  );
}

/**
 * Everything the seal covers of an image or a video. As with `CONTENT`,
 * `satisfies` fails when the type gets a field that isn't here.
 */
const FILE = {
  url: text,
  kind: text,
  mimeType: text,
  bytes: number,
  alt: text,
  aiGenerated: isTrue,
  width: number,
  height: number,
} satisfies Reading<PublishInput["media"][number]>;

/**
 * Everything the seal covers of a post, besides the connection it is for and
 * the time.
 *
 * Each part is read the same way whatever the piece framework does to it on the
 * way in, such as an empty text in place of nothing, or `false` for an unticked
 * box. The API and the piece both read a post through this, so they weigh it
 * alike.
 */
const CONTENT = {
  deliveryId: text,
  role: text,
  title: text,
  text,
  html: text,
  markdown: text,
  excerpt: text,
  tags: (value) => list(value).map(text),
  link: address,
  canonicalUrl: address,
  media: (value) => list(value).map((file) => read(FILE, file)),
  repeat: isTrue,
} satisfies Reading<PublishInput>;

export const SEALED_CONTENT = Object.keys(CONTENT) as (keyof PublishInput)[];
export const MEDIA_FIELDS = Object.keys(FILE) as (keyof typeof FILE)[];

/** What a piece or the API has of a post, as far as the seal looks at it. */
export type Sealed = Record<keyof PublishInput, unknown>;

/** The same text for the same content, whatever the order of an object's keys. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${(value as unknown[]).map(canonical).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** What is signed: the connection, the time, and the content, one fixed way. */
function message(connectionId: string, issuedAt: number, content: Sealed) {
  return canonical({ connectionId, issuedAt, content: read(CONTENT, content) });
}

const hmac = (key: string, text: string) =>
  createHmac("sha256", key).update(text).digest("hex");

/** The seal for a post of this connection, as Masthead makes it. */
export function sealOf(
  key: string,
  connectionId: string,
  content: Sealed,
  issuedAt: number = Date.now(),
): string {
  return `${issuedAt}.${hmac(key, message(connectionId, issuedAt, content))}`;
}

const sameText = (one: string, other: string): boolean => {
  const [a, b] = [Buffer.from(one), Buffer.from(other)];
  return a.length === b.length && timingSafeEqual(a, b);
};

export type SealCheck = "ok" | "missing" | "wrong" | "expired";

/**
 * Whether the seal fits the post, this connection and now. `key` is the
 * connection's own, so a seal made for another connection never fits. The
 * comparison takes the same time whatever is wrong.
 */
export function checkSeal(
  key: string,
  connectionId: string,
  content: Sealed,
  seal: unknown,
  now: number = Date.now(),
): SealCheck {
  if (typeof seal !== "string" || !/^\d+\.[0-9a-f]+$/.test(seal)) {
    return "missing";
  }
  const [stamp, digest] = seal.split(".");
  const issuedAt = Number(stamp);
  const fits = sameText(
    digest,
    hmac(key, message(connectionId, issuedAt, content)),
  );
  if (!fits) return "wrong";
  // The time counts only once the HMAC is right: it is part of what is signed.
  if (Math.abs(now - issuedAt) > SEAL_VALID_MS) return "expired";
  return "ok";
}
