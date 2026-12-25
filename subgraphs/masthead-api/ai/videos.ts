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
import { usualPrice } from "./usual-price.js";

const RESOLUTION = "720p";

/** What the price of a video depends on. */
export interface VideoChoices {
  seconds: number;
  shape?: Shape;
  /** One of the model's. Without it, 720p. */
  resolution?: string;
  /** With sound, unless this is false. */
  audio?: boolean;
  /** Whether there is an image to start with. */
  withImage?: boolean;
}

export interface VideoInput extends Asker, Omit<VideoChoices, "withImage"> {
  postId: string;
  prompt: string;
  /** An image to start with. */
  firstFrame?: Blob;
  /** What the person agreed to pay. At least the highest price. */
  acceptedMaxUsd: number;
}

/**
 * How a video would be made, the most that it can cost, and what it usually
 * does.
 */
export async function planVideo(
  kit: Kit,
  publicationId: string,
  { seconds, shape, audio = true, withImage, ...wish }: VideoChoices,
) {
  const model = await kit.models.chosen("video", publicationId);
  const resolution =
    wish.resolution ??
    model.resolutions.find((one) => one === RESOLUTION) ??
    model.resolutions[0];
  const aspectRatio = shapeFor(model.aspectRatios, shape);
  const options = aspectRatio && {
    seconds,
    resolution,
    aspectRatio,
    audio,
    firstFrame: withImage,
  };
  const maxUsd = options && maxPrice("video", model, options);
  if (!options || !isAmount(maxUsd)) {
    throw badInput(
      "The AI model doesn't make such a video. Choose another length, shape or resolution, or another model in settings.",
    );
  }
  return {
    model,
    options,
    maxUsd,
    usualUsd: await usualPrice(kit, publicationId, "video", model, options),
  };
}

/**
 * Gives the job as it is after the request: RUNNING, or FAILED or UNCLEAR
 * with the reason. It throws if nothing was sent.
 */
export async function startVideo(
  kit: Kit,
  input: VideoInput,
): Promise<VideoJob> {
  const { publication, actorId, postId, acceptedMaxUsd } = input;
  const prompt = input.prompt.trim();
  if (prompt === "") throw badInput("Describe the video.");
  if (prompt.length > MAX_PROMPT_LENGTH) {
    throw badInput(
      `Shorten the prompt to ${MAX_PROMPT_LENGTH} characters or fewer.`,
    );
  }
  const { model, maxUsd, options } = await planVideo(kit, publication.id, {
    ...input,
    withImage: input.firstFrame !== undefined,
  });
  if (
    !isAmount(acceptedMaxUsd) ||
    toMicros(acceptedMaxUsd) < toMicros(maxUsd)
  ) {
    throw priceNotAccepted(formatUsd(maxUsd));
  }
  const firstFrame = input.firstFrame && (await imageAddress(input.firstFrame));

  const access = await kit.client.access(publication.id);
  const reservation = await kit.budget.reserve(
    publication.id,
    actorId,
    maxUsd,
    access.own,
    { kind: "video", model: model.id },
  );
  return runJob(
    kit,
    {
      publication_id: publication.id,
      post_id: postId,
      actor_id: actorId,
    },
    options,
    reservation,
    () =>
      kit.client.startVideo(access.key, {
        model: model.id,
        prompt,
        seconds: options.seconds,
        resolution: options.resolution,
        aspectRatio: options.aspectRatio,
        audio: model.hasAudioChoice ? options.audio : undefined,
        firstFrame,
      }),
  );
}
