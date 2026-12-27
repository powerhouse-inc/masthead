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
import {
  publicGate,
  RETRY_AFTER,
  TooBusy,
  type Gate,
} from "../../../lib/blog/gate.js";
import { logFailure } from "../errors.js";
import { switchboard } from "../permissions/switchboard.js";
import type { Copy } from "../publishing/copies.js";
import { openFile } from "../publishing/files.js";
import type { FileRow, Ledger, Row } from "../publishing/ledger.js";
import {
  createAnswers,
  createBuffers,
  type Answer,
  type AnswerLimits,
} from "./answers.js";
import type { Directory } from "./directory.js";
import { filesIn } from "./files.js";
import { BLOG, mayBeOut, type Shelf } from "./shelf.js";

export interface MediaParts {
  shelf: Shelf;
  directory: Pick<Directory, "of">;
  ledger: Pick<Ledger, "rowsOf" | "filesOf" | "file">;
}

/** As the publisher makes them. Nothing else is even looked up. */
const NAME = /^[\w-]{20,40}\.(?:jpg|png|gif|webp|mp4|mov)$/;

interface File extends Omit<FileRow, "data"> {
  /** Whether the address ends with the article, or stays for a channel. */
  isForReaders: boolean;
}

/** The file that an address leads to, if whoever asks may have it. */
export async function fileAt(
  parts: MediaParts,
  name: string,
): Promise<File | undefined> {
  const { shelf, ledger } = parts;
  if (!NAME.test(name)) return undefined;
  const forReaders = await shelf.fileFor(name);
  const file = forReaders
    ? await ofArticle(parts, forReaders)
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
  { shelf, directory }: MediaParts,
  { post_id, file }: { post_id: string; file: string },
) {
  const placed = await shelf.outOfPost(post_id);
  const copy = placed && (await shelf.copyOf(placed));
  if (!copy || !filesIn(copy).includes(file)) return undefined;
  const where = await directory.of(placed.publication_id);
  if (!where?.isOn) return undefined;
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
    const rounds = (await shelf.copiesOn(post_id, row.channel_id))
      .filter(({ copy }) => filesIn(copy).includes(name))
      .map(({ round }) => round);
    // The row is about the latest round only, and what came before may be out.
    if (rounds.some((round) => round < row.round)) return { post_id, name };
    if (
      rounds.includes(row.round) &&
      (mayBeOut(row) || (await isTheirTurn(row)))
    ) {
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

/** The same of what is in memory, without a copy of it. */
function* slices(
  bytes: Buffer,
  { start, end }: Range,
): Generator<Uint8Array, void> {
  for (let at = start; at <= end; at += PIECE) {
    yield bytes.subarray(at, Math.min(at + PIECE, end + 1));
  }
}

// ── the answer ────────────────────────────────────────────────────────────

const PIECE = 64 * 1024;
const MB = 1024 * 1024;
const DAY = 24 * 3600;
/**
 * What it shows never changes, but it can end: an article's files go with it. So
 * whatever serves many readers asks again every minute, and gets 304 or 404.
 */
const KEPT_BY_READERS = `public, max-age=${DAY}, s-maxage=60`;
const KEPT_FOR_GOOD = `public, max-age=${365 * DAY}, immutable`;

const ALWAYS = {
  "x-content-type-options": "nosniff",
  // It is an image or a video. If it were a page, it could do nothing.
  "content-security-policy": "default-src 'none'; sandbox",
  // A site of one's own shows it, and so do others that have the article.
  "cross-origin-resource-policy": "cross-origin",
};

/** What is sent, before the first byte of it is. */
interface Plan {
  status: number;
  headers: OutgoingHttpHeaders;
  content?: Content;
}
interface Content {
  pieces: AsyncIterable<Uint8Array>;
  close: () => Promise<void> | void;
}

const nothing = (status: 404 | 503, retryAfter = 30): Plan => ({
  status,
  headers: {
    ...ALWAYS,
    "cache-control": "no-store",
    "content-length": 0,
    ...(status === 503 && { "retry-after": String(retryAfter) }),
  },
});
const BUSY = nothing(503, RETRY_AFTER);

const hasTag = (header: string | undefined, etag: string) =>
  header !== undefined &&
  header
    .split(",")
    .map((one) => one.trim().replace(/^W\//, ""))
    .some((one) => one === etag || one === "*");

/** Whose reader has gone away in the middle, which is nobody's mistake. */
const isGone = (error: unknown) =>
  [
    ...["ERR_STREAM_PREMATURE_CLOSE", "ERR_STREAM_UNABLE_TO_PIPE"],
    ...["ERR_STREAM_DESTROYED", "ECONNRESET", "EPIPE"],
  ].includes((error as { code?: string }).code ?? "");

export interface MediaLimits {
  gate: Gate;
  answers: AnswerLimits;
  /** How many bytes of pictures are in memory at once. */
  memory: number;
}

const LIMITS = {
  answers: { most: 200, stalled: 5_000, idle: 60_000 },
  memory: 64 * MB,
};

export function mediaHandler(
  parts: MediaParts,
  { gate = publicGate(), ...given }: Partial<MediaLimits> = {},
) {
  const limits = { ...LIMITS, ...given };
  const answers = createAnswers(limits.answers);
  const buffers = createBuffers({ most: limits.memory });

  /** Everything that asks the database or a disk, while it is one's turn. */
  async function plan(
    { headers: asked, method }: IncomingMessage,
    name: string,
    close: () => void,
  ): Promise<Plan> {
    const file = await fileAt(parts, name);
    if (!file) return nothing(404);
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
    if (hasTag(asked["if-none-match"], etag)) return { status: 304, headers };
    const isSame = !asked["if-range"] || asked["if-range"] === etag;
    const wish = isSame ? rangeOf(asked.range, size) : undefined;
    if (wish === "none") {
      return {
        status: 416,
        headers: {
          ...headers,
          "cache-control": "no-store",
          "content-range": `bytes */${size}`,
          "content-length": 0,
        },
      };
    }
    const range = wish ?? { start: 0, end: size - 1 };
    const { start, end } = range;
    const whole: Plan = {
      status: wish ? 206 : 200,
      headers: {
        ...headers,
        "content-length": end - start + 1,
        ...(wish && { "content-range": `bytes ${start}-${end}/${size}` }),
      },
    };
    if (method === "HEAD") return whole;
    const answer = answers.begin(close);
    if (!answer) return BUSY;
    try {
      const content = await contentOf(file, range);
      if (!content) {
        // Those who don't read have it all. The next one may have more luck.
        answers.makeRoom();
        answer.end();
        return BUSY;
      }
      return {
        ...whole,
        content: {
          pieces: moving(content.pieces, answer),
          async close() {
            answer.end();
            await content.close();
          },
        },
      };
    } catch (error) {
      answer.end();
      if ((error as Error).name !== "AttachmentNotFound") throw error;
      logFailure("A file is gone", error);
      return nothing(404);
    }
  }

  /** Its bytes: Masthead's own copy, or the file that was uploaded. */
  async function contentOf(
    { name, post_id, source, bytes: size }: File,
    range: Range,
  ): Promise<Content | undefined> {
    if (!source.startsWith("ref:")) {
      const opened = await buffers.open(name, size, async () => {
        const kept = await parts.ledger.file(name);
        if (kept?.data == null) throw new Error("The copy has no content");
        return Buffer.from(kept.data, "base64");
      });
      return (
        opened && {
          pieces: Readable.from(slices(opened.bytes, range)),
          close: opened.close,
        }
      );
    }
    const { header, body } = await openFile(source.slice(4), post_id);
    if (header.sizeBytes !== size) {
      await body.cancel();
      throw new Error("The file has another size than it was sealed with");
    }
    // It is read from its beginning, which is work: up to where it starts.
    const pieces = part(body, range);
    const first = await pieces.next();
    return {
      pieces: startingWith(first, pieces),
      close: async () => void (await pieces.return(undefined)),
    };
  }

  return async (
    request: IncomingMessage,
    response: ServerResponse,
    name: string,
  ): Promise<void> => {
    let found: Plan;
    let isLate = false;
    try {
      found = await gate.run(async () => {
        const made = await plan(request, name, () => response.destroy());
        // Nobody waited for it, so nobody else would let go of it.
        if (isLate) await made.content?.close();
        return made;
      });
    } catch (error) {
      isLate = true;
      if (!(error instanceof TooBusy)) {
        logFailure("A file couldn't be read", error);
      }
      found = error instanceof TooBusy ? BUSY : nothing(503);
    }
    const { status, headers, content } = found;
    response.writeHead(status, headers);
    if (!content) {
      response.end();
      return;
    }
    try {
      await pipeline(
        Readable.from(content.pieces, { objectMode: false }),
        response,
      );
    } catch (error) {
      if (!isGone(error)) logFailure("A file broke off", error);
      response.destroy();
    } finally {
      await content.close();
    }
  };
}

/** Notes each time that the reader has taken a piece and wants the next. */
async function* moving(
  pieces: AsyncIterable<Uint8Array>,
  answer: Answer,
): AsyncGenerator<Uint8Array> {
  for await (const piece of pieces) {
    yield piece;
    answer.moved();
  }
}

async function* startingWith(
  first: IteratorResult<Uint8Array, unknown>,
  rest: AsyncIterable<Uint8Array>,
): AsyncGenerator<Uint8Array> {
  if (first.done) return;
  yield first.value;
  yield* rest;
}
