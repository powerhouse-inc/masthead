/** 1 to 4 images for a post, saved and ready to be added to it. */
import type { GraphQLError } from "graphql";
import { randomUUID } from "node:crypto";
import type { Asker, PostText } from "./deps.js";
import { imageAddress, imageFacts, MAX_IMAGE_BYTES } from "./files.js";
import type { Kit } from "./kit.js";
import { highestPrice, meterOf } from "./meter.js";
import type { ImageModel } from "./models.js";
import { covers, formatUsd } from "./money.js";
import { MAX_PROMPT_LENGTH } from "./prices.js";
import {
  badInput,
  imageTooLarge,
  noImage,
  notSaved,
  priceNotAccepted,
} from "./problems.js";
import { imagePrompt } from "./text.js";
import { usualPrice } from "./usual-price.js";

const MOST_IMAGES = 4;
const RESOLUTION = "1K";

/** Width divided by height, as in a module's `aspectRatio`. */
export interface ShapeRange {
  min: number;
  max: number;
}
/** Such as `16:9`, or what a channel takes. */
export type Shape = string | ShapeRange;

/** What the price of images depends on. */
export interface ImageChoices {
  count: number;
  shape?: Shape;
  /** One of the model's. Without it, about a megapixel. */
  resolution?: string;
  /** Whether there is an image to start from. */
  withImage?: boolean;
}

export interface ImageInput extends Asker, Omit<ImageChoices, "withImage"> {
  /** If there is none, it is drafted from the post. */
  prompt?: string;
  post?: PostText;
  /** An image to start from. */
  from?: Blob;
  /** What the person agreed to pay, if they were asked. */
  acceptedMaxUsd?: number;
}

/** What a post keeps of an image, apart from its alt text. */
export interface MadeImage {
  ref: string;
  mimeType: string;
  bytes: number;
  width: number | null;
  height: number | null;
}

export interface MadeImages {
  images: MadeImage[];
  /** The prompt they were made from. */
  prompt: string;
  /** Why there are fewer than were asked for. */
  problem: string | null;
  /** Sentences to show beside the result. */
  notes: string[];
}

const ratioOf = (shape: string) => {
  const [width, height] = shape.split(":").map(Number);
  return width / height;
};

/** In a feed, tall pictures get the most room. */
const IN_A_FEED = ["4:5", "1:1", "16:9", "9:16"];

/** The model's shape that fits a wish, or null. */
export function shapeFor(
  offered: readonly string[],
  wish?: Shape,
): string | null {
  if (typeof wish === "string") return offered.includes(wish) ? wish : null;
  if (!wish) return offered.includes("16:9") ? "16:9" : (offered[0] ?? null);
  const fits = (shape: string) =>
    ratioOf(shape) >= wish.min && ratioOf(shape) <= wish.max;
  return (
    IN_A_FEED.find((shape) => offered.includes(shape) && fits(shape)) ??
    offered.find(fits) ??
    null
  );
}

function resolutionFor({ resolutions }: ImageModel, wish?: string) {
  if (wish) return wish;
  return resolutions.includes(RESOLUTION) ? RESOLUTION : resolutions.at(0);
}

/** How many to ask for in each call. */
function callsFor(count: number, perCall: number): number[] {
  const calls: number[] = [];
  for (let left = count; left > 0; left -= perCall) {
    calls.push(Math.min(left, perCall));
  }
  return calls;
}

/**
 * How images would be made, the most that they can cost, and what they
 * usually do, if that is known. A prompt that has to be drafted first is a
 * text, and comes on top.
 */
export async function planImages(
  kit: Kit,
  publicationId: string,
  { count, shape, resolution: wish, withImage = false }: ImageChoices,
) {
  if (!Number.isInteger(count) || count < 1 || count > MOST_IMAGES) {
    throw badInput(`Ask for 1 to ${MOST_IMAGES} images.`);
  }
  const model = await kit.models.chosen("image", publicationId);
  const aspectRatio = shapeFor(model.aspectRatios, shape) ?? undefined;
  if (!aspectRatio && shape) {
    throw badInput(
      "The AI model doesn't make images in this shape. Choose another shape, or another model in settings.",
    );
  }
  const resolution = resolutionFor(model, wish);
  const calls = callsFor(count, model.perCall).map((number) => {
    const options = { count: number, resolution, from: withImage };
    return { options, usd: highestPrice("image", model, options) };
  });
  const maxUsd = calls.reduce((sum, { usd }) => sum + usd, 0);
  const usualUsd = await usualPrice(kit, publicationId, "image", model, {
    count,
    resolution,
    from: withImage,
  });
  return { model, aspectRatio, resolution, calls, maxUsd, usualUsd };
}

/** Saves a file if it is an image that a post may have, or says why not. */
async function save(
  { saveFile, log }: Kit,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<MadeImage | GraphQLError> {
  const facts = imageFacts(bytes);
  if (!facts) return noImage();
  if (bytes.length > MAX_IMAGE_BYTES) return imageTooLarge();
  const { type, extension, width, height } = facts;
  try {
    const file = new Blob([bytes], { type });
    const { ref } = await saveFile(file, `image-${randomUUID()}.${extension}`);
    return { ref, mimeType: type, bytes: bytes.length, width, height };
  } catch {
    log("AI image: it was made, but couldn't be saved");
    return notSaved();
  }
}

export async function makeImages(
  kit: Kit,
  input: ImageInput,
): Promise<MadeImages> {
  const { publication, actorId, count, from } = input;
  const given = input.prompt?.trim() ?? "";
  if (given.length > MAX_PROMPT_LENGTH) {
    throw badInput(
      `Shorten the prompt to ${MAX_PROMPT_LENGTH} characters or fewer.`,
    );
  }
  if (given === "" && !input.post) throw badInput("Describe the image.");
  const { model, aspectRatio, resolution, calls, maxUsd } = await planImages(
    kit,
    publication.id,
    { ...input, withImage: from !== undefined },
  );
  // Here, because this is the price that is reserved.
  const { acceptedMaxUsd } = input;
  if (acceptedMaxUsd !== undefined && !covers(acceptedMaxUsd, maxUsd)) {
    throw priceNotAccepted(formatUsd(maxUsd), "images");
  }
  const reference = from && (await imageAddress(from));

  const access = await kit.client.access(publication.id);
  const reservation = await kit.budget.reserve(
    publication.id,
    actorId,
    maxUsd,
    access.own,
    { kind: "image", model: model.id },
  );
  const meter = meterOf(kit, reservation, {
    kind: "image",
    model,
    publicationId: publication.id,
    own: access.own,
  });
  let prompt = given;
  let notes: string[] = [];
  let outcomes;
  try {
    if (prompt === "" && input.post) {
      ({ prompt, notes } = await imagePrompt(kit, {
        publication,
        actorId,
        post: input.post,
      }));
    }
    outcomes = await Promise.all(
      calls.map(({ options }) =>
        meter.pay(options, () =>
          kit.client.images(access.key, {
            model: model.id,
            prompt,
            count: options.count,
            resolution,
            aspectRatio,
            from: reference,
          }),
        ),
      ),
    );
  } finally {
    // Before anything is saved: what was paid counts, whatever comes next.
    await meter.close();
  }

  const reasons = outcomes.flatMap((one) => (one.ok ? [] : [one.error]));
  const files = outcomes.flatMap((one) => (one.ok ? one.value : []));
  const images: MadeImage[] = [];
  for (const file of files.slice(0, count)) {
    const saved = await save(kit, file);
    if ("ref" in saved) images.push(saved);
    else reasons.push(saved);
  }
  const [reason = noImage()] = reasons;
  if (images.length === 0) throw reason;
  const missing = count - images.length;
  const problem =
    missing > 0
      ? `${missing} of ${count} images ${missing === 1 ? "is" : "are"} missing. ${reason.message}`
      : null;
  return { images, prompt, problem, notes };
}
