/**
 * The images and videos of posts, for the publication's members. The API sends
 * them itself, so it needs nothing of the Switchboard but the file: its own
 * route gives out signed addresses, and not every Switchboard is set up for it.
 */
import type { BaseSubgraph, Context } from "@powerhousedao/reactor-api";
import { FILE_ROUTE, hashIn } from "../../../lib/post-files.js";
import { isAnswer, logFailure } from "../errors.js";
import { enforcement } from "../permissions/enforcement.js";
import { openFile } from "../publishing/files.js";
import { enter } from "./rooms.js";

type Host = BaseSubgraph;
type Route = ReturnType<Host["http"]["route"]>;

const HEADERS = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  // It is an image or a video. If it were a page, it could do nothing.
  "content-security-policy": "default-src 'none'; sandbox",
  "cross-origin-resource-policy": "cross-origin",
};

const refused = (status: number, error: string) =>
  Response.json({ error }, { status, headers: HEADERS });

const NOT_THERE = "This file isn’t in the post any more. Reload the page.";
const NOT_STORED =
  "The Switchboard doesn’t have this file. Upload it once more.";
const NOT_NOW = "The Switchboard couldn’t read this file. Try again later.";

/** The file as the post has it now, or as it was approved. */
async function fileIn(
  host: Host,
  request: Context,
  { driveId = "", postId = "", hash = "" }: Record<string, string>,
) {
  const { room, me } = await enter(host, request, driveId);
  if (!me() || !room.isThere(postId)) return undefined;
  // One that rests is read only if somebody asks for it.
  if (!room.post(postId)) await room.fetch([postId]);
  const post = room.post(postId);
  return [...(post?.state.media ?? []), ...(post?.approved?.media ?? [])].find(
    ({ ref }) => hashIn(ref) === hash.toLowerCase(),
  );
}

/** Answers a member who asks for a file of a post. */
export async function sendFile(
  host: Host,
  user: Context["user"],
  params: Record<string, string>,
): Promise<Response> {
  if (!user) return refused(401, "Sign in to see this file.");
  if (!(await enforcement()).ok) return refused(503, NOT_NOW);
  // Whoever asks is all that the checks need of a request.
  const request = { user, headers: {} } as Context;
  try {
    const media = await fileIn(host, request, params);
    if (!media) return refused(404, NOT_THERE);
    const { header, body } = await openFile(media.ref, params.postId);
    const isShown = /^(image|video)\/[\w.+-]+$/.test(media.mimeType);
    return new Response(body, {
      headers: {
        ...HEADERS,
        "content-type": isShown ? media.mimeType : "application/octet-stream",
        "content-length": String(header.sizeBytes),
      },
    });
  } catch (error) {
    // The same for all who may not see it: whether it is there is no answer.
    if (isAnswer(error)) return refused(404, NOT_THERE);
    const { name } = error as Error;
    if (name === "AttachmentNotFound" || name === "AttachmentPending") {
      return refused(404, NOT_STORED);
    }
    logFailure("A file of a post couldn't be read", error);
    return refused(503, NOT_NOW);
  }
}

const KEY = Symbol.for("masthead.files");
/** Kept on `globalThis`, so that a reload of the code ends the old one. */
const holder = globalThis as { [KEY]?: Route };

export function openFiles(host: Host): void {
  closeFiles();
  holder[KEY] = host.http.route({
    ...{ method: "GET", path: FILE_ROUTE },
    ...{ auth: "renown-optional", body: "none" },
    handler: (_request, { user, params }) => sendFile(host, user, params),
  });
}

export function closeFiles(): void {
  holder[KEY]?.dispose();
  holder[KEY] = undefined;
}
