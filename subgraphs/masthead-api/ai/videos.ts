/** Starts a video, once somebody has accepted what it can cost at most. */
import type { Asker } from "./deps.js";
import { imageAddress } from "./files.js";
import { shapeFor, type Shape } from "./images.js";
import { runJob, type VideoJob } from "./jobs.js";
import type { Kit } from "./kit.js";
import { maxPrice } from "./models.js";
import { formatUsd, isAmount, toMicros } from "./money.js";
import { MAX_PROMPT_LENGTH } from "./prices.js";
import { badInput, priceNotAccepted } from "./problems.js";

const RESOLUTION = "720p";

export interface VideoInput extends Asker {
  postId: string;
  prompt: string;
  seconds: number;
  shape?: Shape;
  /** One of the model's. Without it, 720p. */
  resolution?: string;
  /** With sound, unless this is false. */
  audio?: boolean;
  /** An image to start with. */
  firstFrame?: Blob;
  /** What the person agreed to pay. At least the highest price. */
  acceptedMaxUsd: number;
}

/**
 * Gives the job as it is after the request: RUNNING, or FAILED or UNCLEAR
 * with the reason. It throws if nothing was sent.
 */
export async function startVideo(
  kit: Kit,
  input: VideoInput,
): Promise<VideoJob> {
  const { publication, actorId, postId, seconds, audio = true } = input;
  const prompt = input.prompt.trim();
  if (prompt === "") throw badInput("Describe the video.");
  if (prompt.length > MAX_PROMPT_LENGTH) {
    throw badInput(
      `Shorten the prompt to ${MAX_PROMPT_LENGTH} characters or fewer.`,
    );
  }
  const firstFrame = input.firstFrame && (await imageAddress(input.firstFrame));

  const model = await kit.models.chosen("video", publication.id);
  const resolution =
    input.resolution ??
    model.resolutions.find((one) => one === RESOLUTION) ??
    model.resolutions[0];
  const aspectRatio = shapeFor(model.aspectRatios, input.shape);
  const most =
    aspectRatio === null
      ? null
      : maxPrice("video", model, {
          seconds,
          resolution,
          aspectRatio,
          audio,
          firstFrame: firstFrame !== undefined,
        });
  if (aspectRatio === null || most === null) {
    throw badInput(
      "The AI model doesn't make such a video. Choose another length, shape or resolution, or another model in settings.",
    );
  }
  const accepted = input.acceptedMaxUsd;
  if (!isAmount(accepted) || toMicros(accepted) < toMicros(most)) {
    throw priceNotAccepted(formatUsd(most));
  }

  const access = await kit.client.access(publication.id);
  const reservation = await kit.budget.reserve(
    publication.id,
    actorId,
    most,
    access.own,
    "video",
  );
  return runJob(
    kit,
    {
      publication_id: publication.id,
      post_id: postId,
      actor_id: actorId,
      seconds,
    },
    reservation,
    () =>
      kit.client.startVideo(access.key, {
        model: model.id,
        prompt,
        seconds,
        resolution,
        aspectRatio,
        audio: model.hasAudioChoice ? audio : undefined,
        firstFrame,
      }),
  );
}
