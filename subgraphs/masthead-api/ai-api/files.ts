/**
 * The files of the AI calls. Nothing refers to a new one yet, so the
 * Switchboard's own routes serve it to nobody: the API gives it to the person
 * who asked for it, and to them only.
 */
import { Post } from "../../../document-models/post/index.js";
import { readFor, requireRole, type Member } from "../access.js";
import { MAX_IMAGE_BYTES } from "../ai/files.js";
import { badInput } from "../ai/problems.js";
import { readUpTo, TooLarge } from "../ai/request.js";
import type { Context } from "@powerhousedao/reactor-api";
import {
  fileNotFound,
  fileUnavailable,
  notReady,
  postNotFound,
} from "./problems.js";
import type { Runtime } from "./runtime.js";

/** A response holds this much of a file. A video takes several. */
export const CHUNK_BYTES = 8 * 1024 * 1024;

export function requireFiles({ files }: Runtime) {
  const found = files();
  if (!found) throw notReady();
  return found;
}

/** A post of the member's publication that they can open. */
export async function requirePost(
  request: Context,
  { publication }: Member,
  postId: string,
) {
  // Whatever goes wrong: it mustn't say whether the document is there.
  const post = await readFor(request, Post, postId).catch(() => undefined);
  if (post?.state.global.publicationId !== publication.header.id) {
    throw postNotFound();
  }
  return post;
}

/** Whether the member asked for this file, and as what. */
async function ownKind(
  { db, kit, unnoted }: Runtime,
  { publication, actor }: Member,
  ref: string,
): Promise<"image" | "video" | null> {
  const image = await db
    .selectFrom("files")
    .select("ref")
    .where("publication_id", "=", publication.header.id)
    .where("actor_id", "=", actor.id)
    .where("ref", "=", ref)
    .executeTakeFirst()
    // What couldn't be written may not be readable either.
    .catch(() => undefined);
  const own = [publication.header.id, actor.id, ref].join("\n");
  if (image || unnoted.has(own)) return "image";
  const video = await kit.db
    .selectFrom("jobs")
    .select("id")
    .where("publication_id", "=", publication.header.id)
    .where("actor_id", "=", actor.id)
    .where("file_ref", "=", ref)
    .executeTakeFirst();
  return video ? "video" : null;
}

async function download(runtime: Runtime, ref: string, documentId: string) {
  const files = requireFiles(runtime);
  return files.download({ ref, documentId }).catch(() => {
    throw fileUnavailable();
  });
}

/** An image to start from: the person's own, or one of the post's. */
export async function sourceImage(
  runtime: Runtime,
  request: Context,
  member: Member,
  ref: string,
  postId: string | null | undefined,
): Promise<Blob> {
  if ((await ownKind(runtime, member, ref)) === null) {
    if (!postId) throw fileNotFound();
    const post = await requirePost(request, member, postId);
    if (!post.state.global.media.some((one) => one.ref === ref)) {
      throw fileNotFound();
    }
  }
  const { header, body } = await download(
    runtime,
    ref,
    postId ?? member.publication.header.id,
  );
  const tooLarge = () =>
    badInput("Start from an image of at most 8 MB, in PNG, JPEG or WebP.");
  if (!header.mimeType.startsWith("image/")) {
    await body.cancel();
    throw tooLarge();
  }
  try {
    const bytes = await readUpTo(new Response(body), MAX_IMAGE_BYTES);
    return new Blob([bytes], { type: header.mimeType });
  } catch (error) {
    if (error instanceof TooLarge) throw tooLarge();
    throw fileUnavailable();
  }
}

/** The bytes from `from` on, at most `length` of them. */
async function slice(
  body: ReadableStream<Uint8Array>,
  from: number,
  length: number,
): Promise<Buffer> {
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let skip = from;
  let left = length;
  while (left > 0) {
    const { done, value } = await reader.read();
    if (done) break;
    const part = value.subarray(skip, skip + left);
    skip = Math.max(0, skip - value.length);
    left -= part.length;
    if (part.length > 0) parts.push(part);
  }
  await reader.cancel();
  return Buffer.concat(parts);
}

/** A part of a file that the member asked for, in base64. */
export async function ownFile(
  runtime: Runtime,
  member: Member,
  ref: string,
  offset: number,
) {
  const kind = await ownKind(runtime, member, ref);
  if (!kind) throw fileNotFound();
  requireRole(member, kind === "video" ? "useVideoAi" : "useImageAi");
  const { header, body } = await download(
    runtime,
    ref,
    member.publication.header.id,
  );
  if (offset < 0 || offset > header.sizeBytes) {
    await body.cancel();
    throw badInput("`offset` has to be within the file.");
  }
  const data = await slice(body, offset, CHUNK_BYTES);
  const end = offset + data.length;
  return {
    mimeType: header.mimeType,
    size: header.sizeBytes,
    offset,
    data: data.toString("base64"),
    next: end < header.sizeBytes && data.length > 0 ? end : null,
  };
}
