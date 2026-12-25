/**
 * Images go to the person's server, videos to Bluesky's video service, which
 * processes them before there is a post. Nothing here is visible to anybody.
 * https://bsky.network/docs/tutorials/video
 */
import { PostRefused, Unclear } from "../../shared/errors.js";
import { checkAnswer, request } from "../../shared/http.js";
import { BLUESKY, jsonOf, type Session } from "./api.js";

const VIDEO_SERVICE = "https://video.bsky.app/xrpc";
const PAUSE = 1500;
const MINUTES_TO_WAIT = 3;

/** Uploads one file to the server and returns what a record refers to it by. */
export async function uploadBlob(session: Session, file: File) {
  const answer = await request({
    method: "POST",
    url: `${session.server}/xrpc/com.atproto.repo.uploadBlob`,
    headers: session.headers,
    body: file,
    timeoutMs: 60_000,
  });
  checkAnswer(answer, BLUESKY);
  const blob = jsonOf(answer)?.blob;
  if (!blob) {
    throw new Unclear("Bluesky's answer to the upload can't be read.");
  }
  return blob;
}

interface Job {
  jobId?: string;
  state?: string;
  blob?: unknown;
  error?: string;
  message?: string;
}

/** The job of an answer, which some answers wrap and some don't. */
const jobOf = (json: unknown) =>
  ((json as { jobStatus?: Job } | null)?.jobStatus ?? json ?? {}) as Job;

/** Has the video service process a video, and returns what refers to it. */
export async function uploadVideo(
  session: Session,
  file: File,
  name: string,
): Promise<unknown> {
  // A token that only lets the service store one blob on this server.
  const query = new URLSearchParams({
    aud: `did:web:${new URL(session.server).hostname}`,
    lxm: "com.atproto.repo.uploadBlob",
    exp: String(Math.floor(Date.now() / 1000) + 30 * 60),
  });
  const granted = await request({
    method: "GET",
    url: `${session.server}/xrpc/com.atproto.server.getServiceAuth?${query}`,
    headers: session.headers,
    timeoutMs: 10_000,
  });
  checkAnswer(granted, BLUESKY);
  const token = jsonOf(granted)?.token;
  if (typeof token !== "string") {
    throw new Unclear("Bluesky's answer to the upload can't be read.");
  }
  const where = new URLSearchParams({ did: session.did, name });
  const answer = await request({
    method: "POST",
    url: `${VIDEO_SERVICE}/app.bsky.video.uploadVideo?${where}`,
    headers: { Authorization: `Bearer ${token}` },
    body: file,
    timeoutMs: 180_000,
  });
  let job = jobOf(answer.json);
  // A video that was processed before comes back with an error and its blob.
  if (job.blob) return job.blob;
  checkAnswer(answer, BLUESKY);

  const deadline = Date.now() + MINUTES_TO_WAIT * 60_000;
  while (job.jobId && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, PAUSE));
    const state = await request({
      method: "GET",
      url: `${VIDEO_SERVICE}/app.bsky.video.getJobStatus?${new URLSearchParams({ jobId: job.jobId })}`,
      timeoutMs: 10_000,
    });
    checkAnswer(state, BLUESKY);
    job = { ...jobOf(state.json), jobId: job.jobId };
    if (job.blob) return job.blob;
    if (job.state === "JOB_STATE_FAILED") {
      throw new PostRefused(
        "Bluesky couldn't process the video. Nothing was posted. Choose another one.",
        job.error ?? job.message,
      );
    }
  }
  throw new PostRefused(
    `Bluesky is still processing the video after ${MINUTES_TO_WAIT} minutes. Nothing was posted. Try again later, or with a smaller video.`,
  );
}
