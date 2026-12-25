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

/** The name of the connection secret that holds a channel's key. */
export const SEAL_KEY = "mastheadSeal";

/**
 * How long a seal is good for. A copy of a run can't be sent later than this;
 * within it, a copy is the same delivery, which the lookup catches. It is a few
 * minutes longer than the longest a run waits between the start and its step,
 * which a crash and the wait for a new owner can stretch.
 */
export const SEAL_VALID_MS = 10 * 60_000;

/**
 * Everything the seal covers: the connection it is for, when it was made, and
 * every part of a post that decides what is posted and where. `SEALED_CONTENT`
 * must be exactly the fields of `PublishInput`; a test fails otherwise, so a new
 * field can't slip past the seal.
 */
export const SEALED_CONTENT = [
  "deliveryId",
  "role",
  "title",
  "text",
  "html",
  "markdown",
  "excerpt",
  "tags",
  "link",
  "canonicalUrl",
  "media",
  "repeat",
] as const;

/** What a piece or the API has of a post, as far as the seal looks at it. */
export type Sealed = Record<(typeof SEALED_CONTENT)[number], unknown>;

const text = (value: unknown) => (typeof value === "string" ? value : "");
const list = (value: unknown): unknown[] =>
  Array.isArray(value) ? (value as unknown[]) : [];
const address = (value: unknown) =>
  typeof value === "string" && value !== "" ? value : null;

/**
 * The same shape for the same post, whatever the piece framework does to the
 * fields on the way in, such as an empty text in place of nothing, or `false`
 * for an unticked box. The API and the piece both read a post through this, so
 * they weigh it alike.
 */
function normalize(content: Sealed): Record<string, unknown> {
  return {
    deliveryId: text(content.deliveryId),
    role: text(content.role),
    title: text(content.title),
    text: text(content.text),
    html: text(content.html),
    markdown: text(content.markdown),
    excerpt: text(content.excerpt),
    tags: list(content.tags).map(text),
    link: address(content.link),
    canonicalUrl: address(content.canonicalUrl),
    media: list(content.media).map((item) => {
      const one = (item ?? {}) as Record<string, unknown>;
      return {
        url: text(one.url),
        kind: text(one.kind),
        mimeType: text(one.mimeType),
        bytes: typeof one.bytes === "number" ? one.bytes : 0,
        alt: text(one.alt),
        aiGenerated: one.aiGenerated === true,
        width: typeof one.width === "number" ? one.width : null,
        height: typeof one.height === "number" ? one.height : null,
      };
    }),
    repeat: content.repeat === true || content.repeat === "true",
  };
}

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
  return canonical({ connectionId, issuedAt, content: normalize(content) });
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
