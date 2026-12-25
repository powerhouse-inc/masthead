/**
 * Uploads to LinkedIn. Nobody sees a file until a post uses it.
 *
 * Read on 2026-12-25:
 * - https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api
 * - https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/videos-api
 */
import { PostRefused, Unclear } from "../../shared/errors.js";
import { checkAnswer, request } from "../../shared/http.js";
import { bearer, call, LINKEDIN } from "./api.js";

const PAUSE = 3000;
const MINUTES_TO_UPLOAD = 4;
const MINUTES_TO_WAIT = 3;

/** The part of an answer that LinkedIn calls `value`. */
async function initialize(
  token: string,
  kind: "images" | "videos",
  upload: Record<string, unknown>,
) {
  const { json } = await call(token, {
    method: "POST",
    path: `/rest/${kind}?action=initializeUpload`,
    json: { initializeUploadRequest: upload },
    timeoutMs: 20_000,
  });
  return (json as { value?: Record<string, unknown> } | null)?.value;
}

const unreadable = () =>
  new Unclear("LinkedIn's answer to the upload can't be read.");

export interface Uploaded {
  urn: string;
  /** Whether it can certainly be shown. */
  isReady: boolean;
}

export async function uploadImage(
  token: string,
  owner: string,
  file: File,
): Promise<Uploaded> {
  const value = await initialize(token, "images", { owner });
  const { uploadUrl, image } = value ?? {};
  if (typeof uploadUrl !== "string" || typeof image !== "string") {
    throw unreadable();
  }
  const sent = await request({
    method: "PUT",
    url: uploadUrl,
    headers: bearer(token),
    body: file,
    timeoutMs: 60_000,
  });
  checkAnswer(sent, LINKEDIN);
  return { urn: image, isReady: true };
}

interface Part {
  uploadUrl: string;
  firstByte: number;
  lastByte: number;
}

/** Uploads a video and waits until it can be shown, if LinkedIn tells. */
export async function uploadVideo(
  token: string,
  owner: string,
  file: File,
): Promise<Uploaded> {
  const value = await initialize(token, "videos", {
    owner,
    fileSizeBytes: file.size,
    uploadCaptions: false,
    uploadThumbnail: false,
  });
  const { video, uploadToken, uploadInstructions } = value ?? {};
  if (typeof video !== "string" || !Array.isArray(uploadInstructions)) {
    throw unreadable();
  }

  const uploadedPartIds: string[] = [];
  const deadline = Date.now() + MINUTES_TO_UPLOAD * 60_000;
  for (const part of uploadInstructions as Part[]) {
    const sent = await request({
      method: "PUT",
      // Signed for this part; it doesn't take the token.
      url: part.uploadUrl,
      headers: { "Content-Type": "application/octet-stream" },
      body: file.slice(part.firstByte, part.lastByte + 1),
      timeoutMs: Math.max(deadline - Date.now(), 1000),
    });
    checkAnswer(sent, LINKEDIN);
    const { etag } = sent.headers;
    if (!etag) throw unreadable();
    uploadedPartIds.push(etag.replaceAll('"', ""));
  }
  await call(token, {
    method: "POST",
    path: "/rest/videos?action=finalizeUpload",
    json: { finalizeUploadRequest: { video, uploadToken, uploadedPartIds } },
    timeoutMs: 30_000,
  });
  return { urn: video, isReady: await processed(token, video) };
}

/**
 * Waits until LinkedIn has processed a video. False if it won't tell: the
 * permission to post may not include looking.
 */
async function processed(token: string, video: string): Promise<boolean> {
  const deadline = Date.now() + MINUTES_TO_WAIT * 60_000;
  while (Date.now() < deadline) {
    const answer = await call(token, {
      method: "GET",
      path: `/rest/videos/${encodeURIComponent(video)}`,
      timeoutMs: 10_000,
      alsoTake: 403,
    });
    if (answer.status === 403) return false;
    const status = (answer.json as { status?: unknown } | null)?.status;
    if (status === "AVAILABLE") return true;
    if (status === "PROCESSING_FAILED") {
      throw new PostRefused(
        "LinkedIn can't use this video. Nothing was posted. It takes MP4 of 3 seconds to 30 minutes, from 75 KB on.",
      );
    }
    await new Promise((resolve) => setTimeout(resolve, PAUSE));
  }
  throw new PostRefused(
    `LinkedIn is still processing the video after ${MINUTES_TO_WAIT} minutes. Nothing was posted. Try again later, or with a smaller file.`,
  );
}
