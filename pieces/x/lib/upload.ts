/**
 * Uploads to X. Nobody sees a file until a post uses it.
 *
 * Read on 2026-12-25:
 * - https://docs.x.com/x-api/media/upload-media
 * - https://docs.x.com/x-api/media/quickstart/media-upload-chunked
 * - https://docs.x.com/x-api/media/create-media-metadata
 */
import { PostRefused, Unclear } from "../../shared/errors.js";
import type { Answer } from "../../shared/http.js";
import { call } from "./api.js";

/** X takes 8 MB at most. */
const PART = 4 * 1024 * 1024;
const MINUTES_TO_UPLOAD = 4;
const MINUTES_TO_WAIT = 3;

interface Media {
  id?: unknown;
  processing_info?: { state?: string; check_after_secs?: number };
}

const mediaOf = ({ json }: Answer) =>
  (json as { data?: Media } | null)?.data ?? {};

function idOf(answer: Answer): string {
  const { id } = mediaOf(answer);
  if (typeof id !== "string" || !/^\d+$/.test(id)) {
    throw new Unclear("X's answer to the upload can't be read.");
  }
  return id;
}

async function uploadImage(token: string, file: File): Promise<Answer> {
  const form = new FormData();
  form.set("media", file);
  const isGif = file.type === "image/gif";
  form.set("media_category", isGif ? "tweet_gif" : "tweet_image");
  return call(token, {
    method: "POST",
    path: "/2/media/upload",
    form,
    timeoutMs: 60_000,
  });
}

async function uploadVideo(token: string, file: File): Promise<Answer> {
  const start = await call(token, {
    method: "POST",
    path: "/2/media/upload/initialize",
    json: {
      media_type: file.type,
      total_bytes: file.size,
      media_category: "tweet_video",
    },
    timeoutMs: 20_000,
  });
  const path = `/2/media/upload/${idOf(start)}`;
  const deadline = Date.now() + MINUTES_TO_UPLOAD * 60_000;
  for (let index = 0; index * PART < file.size; index++) {
    const form = new FormData();
    form.set("segment_index", String(index));
    const part = file.slice(index * PART, (index + 1) * PART);
    form.set("media", part, file.name);
    await call(token, {
      method: "POST",
      path: `${path}/append`,
      form,
      timeoutMs: Math.max(deadline - Date.now(), 1000),
    });
  }
  return call(token, {
    method: "POST",
    path: `${path}/finalize`,
    timeoutMs: 30_000,
  });
}

/** Waits until X has processed a file, if it says that it has to. */
async function processed(token: string, uploaded: Answer): Promise<void> {
  const id = idOf(uploaded);
  const deadline = Date.now() + MINUTES_TO_WAIT * 60_000;
  let { processing_info: info } = mediaOf(uploaded);
  while (info && info.state !== "succeeded") {
    if (info.state === "failed") {
      throw new PostRefused(
        "X can't use this file. Nothing was posted. For a video, it takes MP4 with H.264 and AAC, of 0.5 seconds to 20 minutes.",
      );
    }
    if (Date.now() >= deadline) {
      throw new PostRefused(
        `X is still processing the file after ${MINUTES_TO_WAIT} minutes. Nothing was posted. Try again later, or with a smaller file.`,
      );
    }
    const pause = Math.min(Math.max(info.check_after_secs ?? 1, 1), 30);
    await new Promise((resolve) => setTimeout(resolve, pause * 1000));
    const status = await call(token, {
      method: "GET",
      path: `/2/media/upload?command=STATUS&media_id=${id}`,
      timeoutMs: 10_000,
    });
    ({ processing_info: info } = mediaOf(status));
  }
}

/** Uploads one file with its alt text and returns its id. */
export async function upload(
  token: string,
  file: File,
  alt: string,
): Promise<string> {
  const isVideo = file.type.startsWith("video/");
  const uploaded = await (isVideo ? uploadVideo : uploadImage)(token, file);
  await processed(token, uploaded);
  const id = idOf(uploaded);
  await call(token, {
    method: "POST",
    path: "/2/media/metadata",
    json: { id, metadata: { alt_text: { text: alt } } },
    timeoutMs: 15_000,
  }).catch((error: unknown) => {
    // X doesn't say whether a video can have one. An image always can.
    if (!isVideo || !(error instanceof PostRefused)) throw error;
  });
  return id;
}
