/**
 * The files of what is out, for everybody who has their address. Nobody can
 * guess one, and it works only while something that is out uses the file. Files
 * go through piece by piece, however large they are.
 */
import type {
  IncomingMessage,
  OutgoingHttpHeaders,
  ServerResponse,
} from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { Post } from "../../../document-models/post/index.js";
import { logFailure } from "../errors.js";
import { findPublication, type DriveId } from "../permissions/find.js";
import { switchboard } from "../permissions/switchboard.js";
import type { Copy } from "../publishing/copies.js";
import { openFile } from "../publishing/files.js";
import type { FileRow, Ledger, Row } from "../publishing/ledger.js";
import { isSwitchedOn } from "./articles.js";
import { filesIn } from "./files.js";
import { BLOG, mayBeOut, type Shelf } from "./shelf.js";

export interface MediaParts {
  shelf: Shelf;
  ledger: Pick<Ledger, "rowsOf" | "copiesOf" | "filesOf" | "file">;
}

/** As the publisher makes them. Nothing else is even looked up. */
const NAME = /^[\w-]{20,40}\.(?:jpg|png|gif|webp|mp4|mov)$/;

interface File extends Omit<FileRow, "data"> {
  /** Whether the address ends with the article, or stays for a channel. */
  isForReaders: boolean;
}

/** The file that an address leads to, if whoever asks may have it. */
export async function fileAt(
  { shelf, ledger }: MediaParts,
  name: string,
): Promise<File | undefined> {
  if (!NAME.test(name)) return undefined;
  const forReaders = await shelf.fileFor(name);
  const file = forReaders
    ? await ofArticle(shelf, forReaders)
    : await ofChannel(ledger, shelf, name);
  if (file === undefined) return undefined;
  const files = await ledger.filesOf(file.post_id);
  const found = files.find(
    (one) => one.name === file.name && one.problem === null,
  );
  return found && { ...found, isForReaders: forReaders !== undefined };
}

/** As long as readers see the article, in the version that has the file. */
async function ofArticle(
  shelf: Shelf,
  { post_id, file }: { post_id: string; file: string },
) {
  const placed = await shelf.outOfPost(post_id);
  const copy = placed && (await shelf.copyOf(placed));
  if (!copy || !filesIn(copy).includes(file)) return undefined;
  const publication = await findPublication(placed.drive_id as DriveId);
  if (!publication || !isSwitchedOn(publication)) return undefined;
  return { post_id, name: file };
}

/**
 * Once the post is out on the channel, or may be. What is on a platform stays
 * there, and may show the file from here.
 */
async function ofChannel(
  ledger: MediaParts["ledger"],
  shelf: Shelf,
  name: string,
) {
  const post_id = await shelf.postOfFile(name);
  if (post_id === undefined) return undefined;
  for (const row of await ledger.rowsOf(post_id)) {
    if (row.channel_id === BLOG) continue;
    const copies = await ledger.copiesOf(post_id, row.round);
    const usesIt = copies.some(
      ({ channel_id, copy }) =>
        channel_id === row.channel_id &&
        filesIn(JSON.parse(copy) as Copy).includes(name),
    );
    if (usesIt && (mayBeOut(row) || (await isTheirTurn(row)))) {
      return { post_id, name };
    }
  }
  return undefined;
}

/**
 * Whoever publishes by hand needs the file first, and the ledger doesn't know
 * when that is. Nobody else has been told its name.
 */
async function isTheirTurn({
  post_id,
  channel_id,
}: Pick<Row, "post_id" | "channel_id">): Promise<boolean> {
  const [post] = await switchboard().client.read.getMany([post_id]);
  return (
    Post.utils.isDocumentOfType(post) &&
    post.state.global.deliveries.some(
      ({ channelId, status }) =>
        channelId === channel_id && status === "NEEDS_ACTION",
    )
  );
}

// ── parts of a file ───────────────────────────────────────────────────────

export interface Range {
  /** The first and the last byte, both of them included. */
  start: number;
  end: number;
}

/**
 * The part that `Range` asks for, "none" if the file has none of it, and
 * undefined for a wish that isn't understood: then the whole file is the answer.
 */
export function rangeOf(
  header: string | undefined,
  size: number,
): Range | "none" | undefined {
  const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(header ?? "") ?? [];
  if (!first && !last) return undefined;
  if (!first) {
    const length = Math.min(Number(last), size);
    return length === 0 ? "none" : { start: size - length, end: size - 1 };
  }
  const start = Number(first);
  if (last && Number(last) < start) return undefined;
  if (start >= size) return "none";
  return { start, end: last ? Math.min(Number(last), size - 1) : size - 1 };
}

/** Of a stream, these bytes only. The rest is neither kept nor asked for. */
async function* part(
  body: ReadableStream<Uint8Array>,
  { start, end }: Range,
): AsyncGenerator<Uint8Array> {
  const reader = body.getReader();
  let at = 0;
  try {
    while (at <= end) {
      const { done, value } = await reader.read();
      if (done) throw new Error("The file is shorter than it should be");
      const from = Math.max(start - at, 0);
      const piece = value.subarray(from, end + 1 - at);
      at += value.length;
      if (piece.length > 0) yield piece;
    }
  } finally {
    // Also if nobody listens any more.
    await reader.cancel();
  }
}

// ── the answer ────────────────────────────────────────────────────────────

const DAY = 24 * 3600;
/**
 * What it shows never changes, but it can end: an article's files go with it. So
 * whatever serves many readers asks again every minute, and gets 304 or 404.
 */
const KEPT_BY_READERS = `public, max-age=${DAY}, s-maxage=60`;
const KEPT_FOR_GOOD = `public, max-age=${365 * DAY}, immutable`;
/** How long a connection is kept on which nothing moves. */
const IDLE_MS = 60_000;

const ALWAYS = {
  "x-content-type-options": "nosniff",
  // It is an image or a video. If it were a page, it could do nothing.
  "content-security-policy": "default-src 'none'; sandbox",
  // A site of one's own shows it, and so do others that have the article.
  "cross-origin-resource-policy": "cross-origin",
};

function nothing(response: ServerResponse, status: 404 | 503): void {
  const headers: OutgoingHttpHeaders = {
    ...ALWAYS,
    "cache-control": "no-store",
    "content-length": 0,
  };
  if (status === 503) headers["retry-after"] = "30";
  response.writeHead(status, headers).end();
}

const hasTag = (header: string | undefined, etag: string) =>
  header !== undefined &&
  header
    .split(",")
    .map((one) => one.trim().replace(/^W\//, ""))
    .some((one) => one === etag || one === "*");

/** Whose reader has gone away in the middle, which is nobody's mistake. */
const isGone = (error: unknown) =>
  ["ERR_STREAM_PREMATURE_CLOSE", "ECONNRESET", "EPIPE"].includes(
    (error as { code?: string }).code ?? "",
  );

export const mediaHandler =
  (parts: MediaParts) =>
  async (
    request: IncomingMessage,
    response: ServerResponse,
    name: string,
  ): Promise<void> => {
    let file: File | undefined;
    try {
      file = await fileAt(parts, name);
    } catch (error) {
      logFailure("A file couldn't be looked up", error);
      return nothing(response, 503);
    }
    if (!file) return nothing(response, 404);

    // Its content never changes, so its name says which one it is.
    const etag = `"${name}"`;
    const { bytes: size, mime_type } = file;
    const headers = {
      ...ALWAYS,
      "content-type": mime_type,
      "cache-control": file.isForReaders ? KEPT_BY_READERS : KEPT_FOR_GOOD,
      "accept-ranges": "bytes",
      etag,
    };
    const { headers: asked, method } = request;
    if (hasTag(asked["if-none-match"], etag)) {
      response.writeHead(304, headers).end();
      return;
    }
    const isSame = !asked["if-range"] || asked["if-range"] === etag;
    const range = isSame ? rangeOf(asked.range, size) : undefined;
    if (range === "none") {
      response
        .writeHead(416, {
          ...headers,
          "cache-control": "no-store",
          "content-range": `bytes */${size}`,
          "content-length": 0,
        })
        .end();
      return;
    }
    const { start, end } = range ?? { start: 0, end: size - 1 };
    const head = () =>
      response.writeHead(range ? 206 : 200, {
        ...headers,
        "content-length": end - start + 1,
        ...(range && { "content-range": `bytes ${start}-${end}/${size}` }),
      });
    if (method === "HEAD") {
      head().end();
      return;
    }

    let body: ReadableStream<Uint8Array>;
    try {
      body = await contentOf(parts, file);
    } catch (error) {
      const isLost = (error as Error).name === "AttachmentNotFound";
      logFailure("A file couldn't be read", error);
      return nothing(response, isLost ? 404 : 503);
    }
    response.setTimeout(IDLE_MS, () => response.destroy());
    head();
    try {
      await pipeline(
        Readable.from(part(body, { start, end }), { objectMode: false }),
        response,
      );
    } catch (error) {
      if (!isGone(error)) logFailure("A file broke off", error);
      response.destroy();
    }
  };

/** Its bytes: Masthead's own copy, or the file that was uploaded. */
async function contentOf(
  { ledger }: MediaParts,
  { name, post_id, source, bytes }: File,
): Promise<ReadableStream<Uint8Array>> {
  if (source.startsWith("ref:")) {
    const { header, body } = await openFile(source.slice(4), post_id);
    if (header.sizeBytes !== bytes) {
      await body.cancel();
      throw new Error("The file has another size than it was sealed with");
    }
    return body;
  }
  const kept = await ledger.file(name);
  if (kept?.data == null) throw new Error("The copy has no content");
  return new Blob([Buffer.from(kept.data, "base64")]).stream();
}
