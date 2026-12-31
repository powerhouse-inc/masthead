/**
 * The files of what goes out. Those that people uploaded are looked at before
 * they are sent, since a post only claims what they are. Images from other
 * servers are fetched for `images.ts`, so that nobody else learns who reads
 * the post.
 */
import type { IProcessorHostModule } from "@powerhousedao/reactor-browser";
import { randomBytes } from "node:crypto";
import type { Media } from "./copies.js";
import { imageFacts, isMp4 } from "../ai/files.js";
import { logFailure } from "../errors.js";
import type { FileRow } from "./ledger.js";
import { safeFetch, TooLong, UnsafeAddress } from "../../../lib/safe-fetch.js";

type Attachments = Pick<IProcessorHostModule["attachments"], "download">;

const KEY = Symbol.for("masthead.attachments");
/** Kept on `globalThis`: processors and subgraphs may be separate bundles. */
const holder = globalThis as { [KEY]?: Attachments };

/** Only a processor is given files that can be read without a request. */
export function introduceAttachments(client: Attachments | undefined): void {
  if (client) holder[KEY] = client;
}

/** Why a file can't be used, in words for people. Trying again won't help. */
export class Unusable extends Error {}

/** The same for what may work in a moment. */
export class Passing extends Error {}

export type Fetched = Omit<FileRow, "post_id" | "source" | "at">;

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
};

/** Nobody can guess it, and it tells nothing of the post. */
const newName = (mimeType: string) =>
  `${randomBytes(18).toString("base64url")}.${EXTENSIONS[mimeType] ?? "bin"}`;

/** Reads so many bytes at most, and leaves the rest. */
async function firstBytes(
  body: ReadableStream<Uint8Array>,
  most: number,
): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let length = 0;
  const reader = body.getReader();
  while (length < most) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    length += value.length;
  }
  await reader.cancel();
  return Buffer.concat(parts);
}

/** By its first bytes. */
const typeOf = (bytes: Uint8Array): string | undefined => {
  if (Buffer.from(bytes.subarray(4, 12)).toString("latin1") === "ftypqt  ") {
    return "video/quicktime";
  }
  return imageFacts(bytes)?.type ?? (isMp4(bytes) ? "video/mp4" : undefined);
};

/** Opens a file that somebody has uploaded for the post, to be read once. */
export async function openFile(
  ref: string,
  postId: string,
): ReturnType<Attachments["download"]> {
  const client = holder[KEY];
  if (!client) throw new Error("The Switchboard gave no access to its files");
  return client.download({
    ref: ref as Parameters<Attachments["download"]>[0]["ref"],
    documentId: postId,
  });
}

/** Looks at a file of the post: it has to be what the post says of it. */
export async function lookAtFile(
  ref: string,
  postId: string,
  { mimeType, bytes, kind }: Pick<Media, "mimeType" | "bytes" | "kind">,
): Promise<Fetched> {
  const noun = kind === "VIDEO" ? "video" : "image";
  let header: { sizeBytes: number };
  let start: Uint8Array;
  try {
    const file = await openFile(ref, postId);
    header = file.header;
    start = await firstBytes(file.body, 4096);
  } catch (error) {
    const { name } = error as Error;
    if (name === "AttachmentPending" || name === "AttachmentNotFound") {
      throw new Unusable(
        `The ${noun} isn't there yet: its upload hasn't finished.`,
      );
    }
    throw error;
  }
  if (header.sizeBytes !== bytes || typeOf(start) !== mimeType) {
    throw new Unusable(`The ${noun}'s file isn't what the post says it is.`);
  }
  const name = newName(mimeType);
  const size = { width: null, height: null };
  return {
    name,
    mime_type: mimeType,
    bytes,
    ...size,
    data: null,
    problem: null,
  };
}

const MOST_BYTES = 8 * 1024 * 1024;
/** With all its redirects. */
const IMAGE_MS = 60_000;
const TOO_LARGE = "It is larger than 8 MB.";
/** Too slow, or too much at once. It may work in a moment, as after a 500. */
const PASSES = new Set([408, 425, 429]);
const REDIRECTS = 5;

/** Follows redirects, each checked like the first address, and says where to. */
export async function fetchPublic(
  address: string,
  options: Parameters<typeof safeFetch>[1] = {},
): Promise<{ answer: Response; url: string }> {
  let url = address;
  for (let hop = 0; ; hop++) {
    const answer = await safeFetch(url, options);
    const to = answer.headers.get("location");
    if (answer.status < 300 || answer.status > 399 || !to) {
      return { answer, url };
    }
    await answer.body?.cancel();
    if (hop === REDIRECTS) throw new Unusable("It leads from one to the next.");
    const next = URL.parse(to, url);
    if (next?.protocol !== "https:") {
      throw new Unusable(
        "It leads on to an address that doesn't start with https://.",
      );
    }
    url = next.href;
  }
}

/** Fetches an image that the text shows from another server. */
export async function fetchImage(
  address: string,
  limitMs = IMAGE_MS,
): Promise<Fetched> {
  const { answer } = await fetchPublic(address, {
    maxBytes: MOST_BYTES,
    // Nobody waits for it, and a large one takes its time.
    signal: AbortSignal.timeout(limitMs),
  });
  const { ok, status, body, headers } = answer;
  if (!ok) {
    await body?.cancel();
    logFailure("An image didn't come", `status ${status}`);
    const text =
      status === 404 || status === 410
        ? "Its website says that it isn't there."
        : "Its website doesn't send it.";
    throw status >= 500 || PASSES.has(status)
      ? new Passing(text)
      : new Unusable(text);
  }
  if (Number(headers.get("content-length") ?? 0) > MOST_BYTES) {
    await body?.cancel();
    throw new Unusable(TOO_LARGE);
  }
  const bytes = await answer.bytes().catch((error: unknown) => {
    throw error instanceof TooLong ? new Unusable(TOO_LARGE) : error;
  });
  const facts = imageFacts(bytes);
  if (!facts) throw new Unusable("It isn't a JPEG, PNG, WebP or GIF image.");
  const { type, width, height } = facts;
  return {
    ...{ name: newName(type), mime_type: type, bytes: bytes.length },
    ...{ width, height, data: Buffer.from(bytes).toString("base64") },
    problem: null,
  };
}

/** Whether another try would end the same. */
export const isForGood = (error: unknown): boolean =>
  error instanceof Unusable || error instanceof UnsafeAddress;

/** Why an image can't be copied, in words for people. */
export const whyNot = (error: unknown): string =>
  isForGood(error) || error instanceof Passing
    ? (error as Error).message
    : "Its website doesn't answer.";

// ── files that people have uploaded ───────────────────────────────────────

/** What is looked at before it goes out: a file of the post. */
export interface Wanted {
  /** `ref:` and the reference. */
  source: string;
  media: Pick<Media, "mimeType" | "bytes" | "kind">;
}

export interface FileParts {
  lookAtFile: typeof lookAtFile;
  sleep: (ms: number) => Promise<void>;
}

/** Between the tries. */
const WAITS = [1000, 4000];

/**
 * Looks at a file, or says why it can't be used, as a row to keep. A failure
 * that may pass is tried again twice.
 */
export async function getFile(
  { source, media }: Wanted,
  postId: string,
  parts: FileParts,
): Promise<FileRow> {
  const at = () => new Date().toISOString();
  for (let turn = 0; ; turn++) {
    try {
      const file = await parts.lookAtFile(source.slice(4), postId, media);
      return { ...file, post_id: postId, source, at: at() };
    } catch (error) {
      const isOver = isForGood(error);
      if (!isOver && turn < WAITS.length) {
        await parts.sleep(WAITS[turn]);
        continue;
      }
      if (!isOver) logFailure("A file for a post couldn't be had", error);
      const problem = isOver
        ? (error as Error).message
        : "Masthead couldn't read the post's image or video.";
      return {
        ...{ name: newName(""), post_id: postId, source, mime_type: "" },
        ...{ bytes: 0, width: null, height: null, data: null },
        ...{ problem, at: at() },
      };
    }
  }
}
