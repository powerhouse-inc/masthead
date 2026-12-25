/**
 * Videos in the making. Each job is stored before its request, so that a
 * restart at any point loses no video that is known to be made, and starts
 * none twice. Money is counted before a job's state says that it is over.
 */
import { randomUUID } from "node:crypto";
import type { Selectable } from "kysely";
import type { Reservation } from "./budget.js";
import { DOWNLOAD_DEADLINE, SHORT_DEADLINE } from "./client.js";
import { isMp4 } from "./files.js";
import type { Kit } from "./kit.js";
import { refused, VIDEO } from "./problems.js";
import type { Outcome } from "./request.js";
import type { AiDB } from "./tables.js";

/** How often `tick` has to run. */
export const POLL_MS = 15_000;
const MINUTE = 60_000;
/** Longer than any request that starts a video. */
const START_MS = 5 * MINUTE;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const JOBS_AT_ONCE = 10;

type Job = Selectable<AiDB["jobs"]>;

export interface VideoJob {
  id: string;
  postId: string;
  actorId: string;
  /** UNCLEAR if nobody knows whether it was made. It is never sent again. */
  state: "RUNNING" | "READY" | "FAILED" | "UNCLEAR";
  /** What to tell people if it is FAILED or UNCLEAR. */
  message: string | null;
  /** Of a READY one. `seconds` is what was asked for. */
  file: {
    ref: string;
    mimeType: string;
    bytes: number;
    seconds: number;
  } | null;
  createdAt: string;
}

const viewOf = (job: Job): VideoJob => ({
  id: job.id,
  postId: job.post_id,
  actorId: job.actor_id,
  state: job.state === "STARTING" ? "RUNNING" : job.state,
  message: job.message,
  file:
    job.file_ref !== null && job.mime_type !== null && job.bytes !== null
      ? {
          ref: job.file_ref,
          mimeType: job.mime_type,
          bytes: job.bytes,
          seconds: job.seconds,
        }
      : null,
  createdAt: job.created_at,
});

const isoIn = ({ now }: Kit, ms: number) =>
  new Date(now().getTime() + ms).toISOString();

/** Changes a job, unless it has left these states meanwhile. */
async function change(
  { db }: Kit,
  { id }: Pick<Job, "id">,
  from: Job["state"][],
  to: Partial<Job>,
): Promise<void> {
  await db
    .updateTable("jobs")
    .set(to)
    .where("id", "=", id)
    .where("state", "in", from)
    .execute();
}

/** The jobs of a post, newest first. */
export async function jobsOf(
  { db }: Kit,
  publicationId: string,
  postId: string,
): Promise<VideoJob[]> {
  const jobs = await db
    .selectFrom("jobs")
    .selectAll()
    .where("publication_id", "=", publicationId)
    .where("post_id", "=", postId)
    .orderBy("created_at", "desc")
    .execute();
  return jobs.map(viewOf);
}

/** Stores a job, makes its request and stores what came of that. */
export async function runJob(
  kit: Kit,
  job: Pick<Job, "publication_id" | "post_id" | "actor_id" | "seconds">,
  reservation: Reservation,
  request: () => Promise<Outcome<string>>,
): Promise<VideoJob> {
  const row: Job = {
    ...job,
    id: randomUUID(),
    spend_id: reservation.id,
    remote_id: null,
    state: "STARTING",
    message: null,
    file_ref: null,
    mime_type: null,
    bytes: null,
    poll_after: isoIn(kit, START_MS),
    created_at: isoIn(kit, 0),
  };
  try {
    await kit.db.insertInto("jobs").values(row).execute();
  } catch (error) {
    // Nothing was sent.
    await reservation.release();
    throw error;
  }
  const outcome = await request();
  let result: Partial<Job>;
  if (outcome.ok) {
    result = {
      state: "RUNNING",
      message: null,
      remote_id: outcome.value,
      poll_after: isoIn(kit, POLL_MS),
    };
  } else {
    await reservation.settle(outcome.costUsd, false);
    result =
      outcome.costUsd === null
        ? { state: "UNCLEAR", message: VIDEO.unclear }
        : { state: "FAILED", message: outcome.error.message };
  }
  try {
    // If this took so long that `tick` gave up on it, it is known after all.
    await change(kit, row, ["STARTING", "UNCLEAR"], result);
  } catch (error) {
    // It becomes UNCLEAR by itself. This is for whoever looks for the video.
    kit.log(
      `AI video job ${row.id}: ${result.remote_id ? `started as ${result.remote_id}, but that` : "its state"} couldn't be stored`,
    );
    throw error;
  }
  return viewOf({ ...row, ...result });
}

/** Closes a job that nobody knows more about. Its maximum counts. */
async function giveUp(kit: Kit, job: Job) {
  await kit.budget.open(job.spend_id).settle(null);
  await change(kit, job, [job.state], {
    state: "UNCLEAR",
    message: VIDEO.unclear,
  });
}

/** Fetches and saves a finished video, or leaves it for the next time. */
async function finish(kit: Kit, job: Job, key: string, remoteId: string) {
  // Nobody else fetches it meanwhile. After a crash, it is tried again then.
  await change(kit, job, ["RUNNING"], {
    poll_after: isoIn(kit, DOWNLOAD_DEADLINE + MINUTE),
  });
  const fail = (message: string) =>
    change(kit, job, ["RUNNING"], { state: "FAILED", message });

  const file = await kit.client.videoFile(key, remoteId);
  if (file === "gone") return fail(VIDEO.gone);
  if (file === "too-large") return fail(VIDEO.tooLarge);
  if (file === "later") {
    return ageOf(kit, job) > 7 * DAY
      ? fail(VIDEO.gone)
      : wait(kit, job, MINUTE);
  }
  if (!isMp4(file)) return fail(VIDEO.unusable);

  const mime_type = "video/mp4";
  let ref: string;
  try {
    const blob = new Blob([file], { type: mime_type });
    ({ ref } = await kit.saveFile(blob, `video-${job.id}.mp4`));
  } catch {
    kit.log(`AI video job ${job.id}: the file couldn't be saved`);
    return;
  }
  return change(kit, job, ["RUNNING"], {
    state: "READY",
    file_ref: ref,
    mime_type,
    bytes: file.length,
  });
}

const ageOf = ({ now }: Kit, job: Job) =>
  now().getTime() - Date.parse(job.created_at);

/** Until the next try. After a day, once an hour is enough. */
const wait = (kit: Kit, job: Job, ms: number) =>
  change(kit, job, ["RUNNING"], {
    poll_after: isoIn(kit, ageOf(kit, job) > DAY ? HOUR : ms),
  });

/** Asks how a video is doing, and does what follows from it. */
async function advance(kit: Kit, job: Job) {
  if (job.state === "STARTING" || job.remote_id === null) {
    return giveUp(kit, job);
  }
  // Of two that come at the same time, one asks, and until it has an answer
  // nobody else does.
  const claimed = await kit.db
    .updateTable("jobs")
    .set({ poll_after: isoIn(kit, SHORT_DEADLINE + MINUTE) })
    .where("id", "=", job.id)
    .where("state", "=", "RUNNING")
    .where("poll_after", "=", job.poll_after)
    .returning("id")
    .executeTakeFirst();
  if (!claimed) return;

  const access = await kit.client.access(job.publication_id).catch(() => null);
  const video =
    access && (await kit.client.videoState(access.key, job.remote_id));
  const spend = kit.budget.open(job.spend_id);
  switch (video?.state) {
    case "completed":
      await spend.settle(video.costUsd);
      await finish(kit, job, access?.key ?? "", job.remote_id);
      return;
    case "failed":
    case "cancelled":
    case "expired":
      // One that was refused only after it was made can cost something.
      if (video.costUsd === null) await spend.release();
      else await spend.settle(video.costUsd, false);
      await change(kit, job, ["RUNNING"], {
        state: "FAILED",
        message: video.refused ? refused().message : VIDEO.failed,
      });
      return;
    default:
      if (ageOf(kit, job) > 7 * DAY) await giveUp(kit, job);
      else await wait(kit, job, POLL_MS);
  }
}

/**
 * Moves every job on that is due. It has to run every 15 seconds, also after
 * a restart. It doesn't matter if one starts before the last one is done.
 */
export async function tick(kit: Kit): Promise<void> {
  const due = await kit.db
    .selectFrom("jobs")
    .selectAll()
    .where("state", "in", ["STARTING", "RUNNING"])
    .where("poll_after", "<=", isoIn(kit, 0))
    .orderBy("poll_after")
    .limit(JOBS_AT_ONCE)
    .execute();
  await Promise.all(
    due.map((job) =>
      advance(kit, job).catch(() =>
        kit.log(`AI video job ${job.id}: couldn't be moved on`),
      ),
    ),
  );
}
